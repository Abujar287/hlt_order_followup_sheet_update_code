import { useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { DEFAULT_LOGIN_URL, DEFAULT_REPORT_URL } from './data/defaultJobs';
import { AutomationPanel } from './components/AutomationPanel';

function toSafeHttpUrl(raw: string): string | undefined {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Invalid URL
  }
  return undefined;
}

export default function App() {
  const [loginUrl, setLoginUrl] = useState(DEFAULT_LOGIN_URL);
  const [reportUrl, setReportUrl] = useState(DEFAULT_REPORT_URL);
  const [popupOpen, setPopupOpen] = useState(false);

  const safeLoginUrl = toSafeHttpUrl(loginUrl);
  const safeReportUrl = toSafeHttpUrl(reportUrl);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="border-b border-slate-800 bg-slate-950">
        <div className="max-w-[900px] mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            Metabase Launcher
          </span>

          {safeLoginUrl && (
            <a
              href={safeLoginUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setPopupOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Run</span>
            </a>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-[900px] w-full mx-auto px-6 py-10">
        <AutomationPanel
          loginUrl={loginUrl}
          onLoginUrlChange={setLoginUrl}
          reportUrl={reportUrl}
          onReportUrlChange={setReportUrl}
          safeLoginUrl={safeLoginUrl}
          onAfterRunClick={() => setPopupOpen(true)}
        />
      </main>

      {/* Step 2 Popup Modal (no broken iframe) */}
      {popupOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Open 2nd Link"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-[520px] bg-slate-900 border border-slate-700 rounded-xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-3.5">
              <div>
                <h3 className="text-base font-semibold text-slate-100">
                  1st Link Opened in Chrome
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Metabase blocks embedded iframes, so it opens directly in Chrome with your VPN. After signing in there, open the 2nd link below.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPopupOpen(false)}
                aria-label="Close popup"
                className="p-1.5 text-slate-400 hover:text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 font-mono text-xs text-slate-300 break-all">
              {reportUrl}
            </div>

            <div className="flex items-center justify-end gap-3">
              {safeLoginUrl && (
                <a
                  href={safeLoginUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <span>Re-open 1st Link</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {safeReportUrl && (
                <a
                  href={safeReportUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap"
                >
                  <span>Open 2nd Link (Report)</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
