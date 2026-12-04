import React from 'react';
import { ExternalLink } from 'lucide-react';

interface AutomationPanelProps {
  loginUrl: string;
  onLoginUrlChange: (value: string) => void;
  reportUrl: string;
  onReportUrlChange: (value: string) => void;
  safeLoginUrl?: string;
  onAfterRunClick: () => void;
}

export const AutomationPanel: React.FC<AutomationPanelProps> = ({
  loginUrl,
  onLoginUrlChange,
  reportUrl,
  onReportUrlChange,
  safeLoginUrl,
  onAfterRunClick,
}) => {
  return (
    <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-5">
      <div className="border-b border-slate-800 pb-3.5">
        <h2 className="text-base font-semibold text-slate-100">
          Metabase Link Launcher
        </h2>
      </div>

      {/* 1st Link: Login URL */}
      <div>
        <label
          htmlFor="metabase-login-url"
          className="block text-xs font-medium text-slate-300 mb-1.5"
        >
          1st Link (Login URL)
        </label>
        <input
          id="metabase-login-url"
          type="url"
          value={loginUrl}
          onChange={(e) => onLoginUrlChange(e.target.value)}
          className="w-full px-3.5 py-2.5 text-xs font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 transition-colors"
        />
      </div>

      {/* 2nd Link: Target Question URL */}
      <div>
        <label
          htmlFor="metabase-report-url"
          className="block text-xs font-medium text-slate-300 mb-1.5"
        >
          2nd Link (Report URL)
        </label>
        <input
          id="metabase-report-url"
          type="url"
          value={reportUrl}
          onChange={(e) => onReportUrlChange(e.target.value)}
          className="w-full px-3.5 py-2.5 text-xs font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 transition-colors"
        />
      </div>

      {/* Run Action Bar */}
      <div className="pt-3 border-t border-slate-800 flex items-center justify-end">
        {safeLoginUrl ? (
          <a
            href={safeLoginUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onAfterRunClick}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Run</span>
          </a>
        ) : (
          <span className="text-xs text-rose-400">
            Enter a valid http:// or https:// URL for 1st Link.
          </span>
        )}
      </div>
    </section>
  );
};
