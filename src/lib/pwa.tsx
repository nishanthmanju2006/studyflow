import React, { useEffect, useState } from 'react';
import { Download, Smartphone, WifiOff } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsAndroid(/android/.test(ua));
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isAndroid,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  return isOnline;
}

export function PWAInstallButton({
  compact = false,
  onOpenMobilePage,
}: {
  compact?: boolean;
  onOpenMobilePage?: () => void;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center gap-1.5 font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
          compact
            ? 'px-3 py-1.5 text-xs border border-[#0F4C5C] text-[#0F4C5C] bg-[#EBF3F5] hover:bg-[#D5E9EE]'
            : 'px-4 py-2 text-sm bg-[#F59E0B] text-[#0B2430] hover:bg-[#FBBF24] font-semibold'
        }`}
      >
        <Download className="w-3.5 h-3.5" />
        Install App
      </button>
    );
  }

  if (isIOS || onOpenMobilePage) {
    return (
      <>
        <button
          type="button"
          onClick={() => {
            if (isIOS) setShowGuide(true);
            else if (onOpenMobilePage) onOpenMobilePage();
          }}
          className={`inline-flex items-center gap-1.5 font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            compact
              ? 'px-2.5 py-1.5 text-xs border border-[#D0D5DD] text-[#344054] bg-white hover:bg-[#F8FAFC]'
              : 'px-4 py-2 text-sm bg-white text-[#0F4C5C] border border-[#CBD5E1] hover:bg-[#EBF3F5]'
          }`}
        >
          <Smartphone className="w-3.5 h-3.5" />
          Android / App
        </button>

        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B2430]/75 p-4">
            <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl space-y-3">
              <h3 className="font-display text-lg font-semibold text-[#101828]">
                Add StudyFlow to Home Screen
              </h3>
              <p className="text-sm text-[#475467] leading-relaxed">
                1. Tap the <strong>Share</strong> button in your browser toolbar.<br />
                2. Select <strong>Add to Home Screen</strong>.<br />
                3. Launch StudyFlow full-screen like a native app.
              </p>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full rounded-lg bg-[#0F4C5C] py-2 text-sm font-medium text-white hover:bg-[#0B3A47]"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 md:bottom-5 left-4 z-50 flex items-center gap-2 rounded-lg bg-[#B45309] text-white px-3.5 py-2 text-xs font-medium shadow-lg">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      Offline mode — using saved study packs & cache.
    </div>
  );
}
