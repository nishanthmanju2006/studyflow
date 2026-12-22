import React, { useEffect, useState } from 'react';
import { ExternalLink, Loader2, PlayCircle } from 'lucide-react';
import { extractYouTubeId } from '../lib/sm2';

export interface YouTubePreviewMeta {
  youtubeId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  watchUrl: string;
  embedUrl: string;
}

export function YouTubePreviewCard({
  url,
  onMetaLoaded,
  actionLabel,
  onAction,
  actionBusy,
  compact = false,
}: {
  url: string;
  onMetaLoaded?: (meta: YouTubePreviewMeta | null) => void;
  actionLabel?: string;
  onAction?: (meta: YouTubePreviewMeta) => void;
  actionBusy?: boolean;
  compact?: boolean;
}) {
  const youtubeId = extractYouTubeId(url);
  const [meta, setMeta] = useState<YouTubePreviewMeta | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!youtubeId) {
      setMeta(null);
      onMetaLoaded?.(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    fetch('/api/youtube/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `https://www.youtube.com/watch?v=${youtubeId}` }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: YouTubePreviewMeta | null) => {
        if (cancelled) return;
        const resolved: YouTubePreviewMeta = data || {
          youtubeId,
          title: `YouTube Lecture (${youtubeId})`,
          channelTitle: 'YouTube',
          thumbnailUrl: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`,
          watchUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
          embedUrl: `https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0`,
        };
        setMeta(resolved);
        onMetaLoaded?.(resolved);
      })
      .catch(() => {
        if (cancelled) return;
        const fallback: YouTubePreviewMeta = {
          youtubeId,
          title: `YouTube Lecture (${youtubeId})`,
          channelTitle: 'YouTube',
          thumbnailUrl: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`,
          watchUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
          embedUrl: `https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0`,
        };
        setMeta(fallback);
        onMetaLoaded?.(fallback);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [youtubeId]);

  if (!youtubeId) return null;

  return (
    <div className="bg-white border border-[#E4E7EC] rounded-xl overflow-hidden">
      <div className="grid sm:grid-cols-12 gap-0 items-stretch">
        <div className={`${compact ? 'sm:col-span-6' : 'sm:col-span-7'} bg-black aspect-video`}>
          <iframe
            key={youtubeId}
            src={`https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0`}
            title={meta?.title || 'YouTube preview'}
            className="w-full h-full"
            referrerPolicy="strict-origin-when-cross-origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
          />
        </div>
        <div className={`${compact ? 'sm:col-span-6 p-4' : 'sm:col-span-5 p-5'} flex flex-col justify-between gap-3`}>
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs text-[#047857] font-medium">
              <PlayCircle className="w-3.5 h-3.5" />
              Live video preview
            </div>
            {loading ? (
              <div className="flex items-center gap-2 text-xs text-[#667085] pt-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Loading title & channel...
              </div>
            ) : (
              <>
                <h4 className="font-display text-base font-semibold text-[#101828] leading-snug line-clamp-2">
                  {meta?.title || `YouTube Lecture (${youtubeId})`}
                </h4>
                <p className="text-xs text-[#667085] truncate">
                  {meta?.channelTitle || 'YouTube'} · ID {youtubeId}
                </p>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onAction && actionLabel && (
              <button
                type="button"
                disabled={actionBusy || !meta}
                onClick={() => meta && onAction(meta)}
                className="px-4 py-2 text-xs font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {actionBusy ? 'Generating deck...' : actionLabel}
              </button>
            )}
            <a
              href={`https://www.youtube.com/watch?v=${youtubeId}`}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#475467] hover:text-[#101828] whitespace-nowrap"
            >
              <ExternalLink className="w-3 h-3" />
              Open on YouTube
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
