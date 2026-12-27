import { useState } from 'react';
import { Download, Monitor, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall, type InstallPlatform } from '../lib/usePWAInstall';

const PLATFORM_TABS: { id: Exclude<InstallPlatform, 'desktop'>; label: string }[] = [
  { id: 'android', label: 'Android' },
  { id: 'ios', label: 'iPhone / iPad' },
  { id: 'windows', label: 'Windows' },
];

export function PWAInstallButton() {
  const { isInstallable, isInstalled, platform, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [activeTab, setActiveTab] = useState<Exclude<InstallPlatform, 'desktop'>>(
    platform === 'ios' ? 'ios' : platform === 'android' ? 'android' : 'windows'
  );

  // Hide completely when already running as an installed standalone app
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setActiveTab(platform === 'ios' ? 'ios' : platform === 'android' ? 'android' : 'windows');
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
          isInstallable
            ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
            : 'bg-[#11161E] border border-[#222B38] hover:border-blue-500/50 text-slate-200 hover:text-white'
        }`}
        title="Install PulseDeck on Android, iPhone, iPad, or Windows"
      >
        {platform === 'ios' || platform === 'android' ? (
          <Smartphone className="w-3.5 h-3.5" />
        ) : (
          <Download className="w-3.5 h-3.5" />
        )}
        <span>{isInstallable ? 'Install App' : 'Install'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-app-title"
            className="w-full max-w-md rounded-2xl bg-[#11161E] border border-[#222B38] p-6 shadow-2xl space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/apple-touch-icon.png"
                  alt="PulseDeck app icon"
                  className="w-12 h-12 rounded-xl border border-[#222B38] shrink-0"
                />
                <div>
                  <h3 id="install-app-title" className="text-base font-semibold text-white">
                    Install PulseDeck
                  </h3>
                  <p className="text-xs text-slate-400">
                    Installs directly as a standalone app — no zip files or folders.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#171E29]"
                aria-label="Close install guide"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#0A0D12] border border-[#222B38] p-1">
              {PLATFORM_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-1.5 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === tab.id
                      ? 'bg-[#1F2937] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activeTab === 'android' && (
              <ol className="space-y-2.5 text-sm text-slate-300">
                <li className="flex gap-2.5">
                  <span className="shrink-0 w-5 h-5 rounded-full bg-blue-600/20 text-blue-400 text-xs font-semibold flex items-center justify-center mt-0.5">
                    1
                  </span>
                  <span>
                    Open this HTTPS link in <strong className="text-white">Chrome</strong> or{' '}
                    <strong className="text-white">Edge</strong> on Android.
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="shrink-0 w-5 h-5 rounded-full bg-blue-600/20 text-blue-400 text-xs font-semibold flex items-center justify-center mt-0.5">
                    2
                  </span>
                  <span>
                    Tap the <strong className="text-white">menu (⋮)</strong> in the top-right corner.
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="shrink-0 w-5 h-5 rounded-full bg-blue-600/20 text-blue-400 text-xs font-semibold flex items-center justify-center mt-0.5">
                    3
                  </span>
                  <span>
                    Tap <strong className="text-white">Install app</strong> (or{' '}
                    <strong className="text-white">Add to Home screen</strong>) to launch full-screen
                    from your app drawer.
                  </span>
                </li>
              </ol>
            )}

            {activeTab === 'ios' && (
              <ol className="space-y-2.5 text-sm text-slate-300">
                <li className="flex gap-2.5">
                  <span className="shrink-0 w-5 h-5 rounded-full bg-blue-600/20 text-blue-400 text-xs font-semibold flex items-center justify-center mt-0.5">
                    1
                  </span>
                  <span>
                    Open this HTTPS link in <strong className="text-white">Safari</strong> on your
                    iPhone or iPad.
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="shrink-0 w-5 h-5 rounded-full bg-blue-600/20 text-blue-400 text-xs font-semibold flex items-center justify-center mt-0.5">
                    2
                  </span>
                  <span className="flex flex-wrap items-center gap-1">
                    Tap <strong className="text-white">Share</strong>
                    <Share className="w-3.5 h-3.5 text-blue-400 inline" />
                    in the Safari toolbar.
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="shrink-0 w-5 h-5 rounded-full bg-blue-600/20 text-blue-400 text-xs font-semibold flex items-center justify-center mt-0.5">
                    3
                  </span>
                  <span>
                    Scroll down, tap <strong className="text-white">Add to Home Screen</strong>,
                    then tap <strong className="text-white">Add</strong>.
                  </span>
                </li>
              </ol>
            )}

            {activeTab === 'windows' && (
              <ol className="space-y-2.5 text-sm text-slate-300">
                <li className="flex gap-2.5">
                  <span className="shrink-0 w-5 h-5 rounded-full bg-blue-600/20 text-blue-400 text-xs font-semibold flex items-center justify-center mt-0.5">
                    1
                  </span>
                  <span>
                    Open this HTTPS link in <strong className="text-white">Microsoft Edge</strong>{' '}
                    or <strong className="text-white">Google Chrome</strong>.
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="shrink-0 w-5 h-5 rounded-full bg-blue-600/20 text-blue-400 text-xs font-semibold flex items-center justify-center mt-0.5">
                    2
                  </span>
                  <span className="flex flex-wrap items-center gap-1">
                    Click the <strong className="text-white">Install</strong> icon
                    <Monitor className="w-3.5 h-3.5 text-blue-400 inline" />
                    on the right side of the address bar (or menu →{' '}
                    <strong className="text-white">Apps → Install PulseDeck</strong>).
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="shrink-0 w-5 h-5 rounded-full bg-blue-600/20 text-blue-400 text-xs font-semibold flex items-center justify-center mt-0.5">
                    3
                  </span>
                  <span>
                    Pin PulseDeck to your <strong className="text-white">Taskbar</strong> or{' '}
                    <strong className="text-white">Start Menu</strong> to run it in its own window.
                  </span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-lg bg-[#171E29] hover:bg-[#1F2937] border border-[#222B38] py-2 text-xs font-medium text-slate-200 transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
}
