import React, { useState } from 'react';
import { ExternalLink, Eye, EyeOff, Loader2, Play } from 'lucide-react';
import type { RunStatus } from '../types/metabase';

interface AutomationPanelProps {
  loginUrl: string;
  onLoginUrlChange: (value: string) => void;
  reportUrl: string;
  onReportUrlChange: (value: string) => void;
  downloadPath: string;
  onDownloadPathChange: (value: string) => void;
  username: string;
  onUsernameChange: (value: string) => void;
  password: string;
  onPasswordChange: (value: string) => void;
  useEnvCredentials: boolean;
  onUseEnvCredentialsChange: (value: boolean) => void;
  hasEnvCredentials: boolean;
  extensionInstalled: boolean;
  singleTabLaunchUrl?: string;
  status: RunStatus;
  onRunAutomation: () => void;
}

export const AutomationPanel: React.FC<AutomationPanelProps> = ({
  loginUrl,
  onLoginUrlChange,
  reportUrl,
  onReportUrlChange,
  downloadPath,
  onDownloadPathChange,
  username,
  onUsernameChange,
  password,
  onPasswordChange,
  useEnvCredentials,
  onUseEnvCredentialsChange,
  hasEnvCredentials,
  extensionInstalled,
  singleTabLaunchUrl,
  status,
  onRunAutomation,
}) => {
  const [showPassword, setShowPassword] = useState(false);
  const isRunning = status === 'running';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isRunning) {
      onRunAutomation();
    }
  };

  return (
    <section className="bg-slate-900 border border-slate-800 rounded-xl p-6">
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Metabase Auto Login &amp; Export
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Opens 1st Link in 1 Chrome tab, enters email &amp; password, clicks Sign in, and exports .xlsx.
            </p>
          </div>

          {singleTabLaunchUrl && (
            <a
              href={singleTabLaunchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open 1st Link Only</span>
            </a>
          )}
        </div>

        <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          {extensionInstalled ? (
            <span className="text-emerald-400 font-medium">
              Chrome Extension active — Auto Sign In runs directly in your VPN Chrome (no 403).
            </span>
          ) : (
            <>
              <span className="text-slate-300 leading-relaxed">
                Install the Chrome Extension once (<code className="text-sky-300">chrome://extensions</code> → Developer mode → Load unpacked) to auto-login with your PC&apos;s VPN and bypass cloud 403.
              </span>
              <a
                href="/api/extension/download"
                download="metabase-sheetflow-extension.zip"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <span>Download Chrome Extension (.zip)</span>
              </a>
            </>
          )}
        </div>

        {/* 1st Link & 2nd Link */}
        <div className="grid grid-cols-1 gap-4">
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
              required
              value={loginUrl}
              onChange={(e) => onLoginUrlChange(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="metabase-report-url"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              2nd Link (Report URL — same tab)
            </label>
            <input
              id="metabase-report-url"
              type="url"
              required
              value={reportUrl}
              onChange={(e) => onReportUrlChange(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 transition-colors"
            />
          </div>
        </div>

        {/* Credentials */}
        {hasEnvCredentials && (
          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={useEnvCredentials}
              onChange={(e) => onUseEnvCredentialsChange(e.target.checked)}
              className="rounded border-slate-700 bg-slate-950 text-sky-400 focus:ring-sky-500"
            />
            <span>Use saved server `.env` Metabase credentials</span>
          </label>
        )}

        {!useEnvCredentials && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="metabase-username"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Email Address / Username
              </label>
              <input
                id="metabase-username"
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => onUsernameChange(e.target.value)}
                placeholder="name@company.com"
                className="w-full px-3.5 py-2.5 text-xs bg-slate-950 border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500 transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="metabase-password"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="metabase-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => onPasswordChange(e.target.value)}
                  placeholder="Enter Metabase password"
                  className="w-full pl-3.5 pr-10 py-2.5 text-xs bg-slate-950 border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        )}

        <div>
          <label
            htmlFor="metabase-download-path"
            className="block text-xs font-medium text-slate-300 mb-1.5"
          >
            Download Folder (Windows local path)
          </label>
          <input
            id="metabase-download-path"
            type="text"
            value={downloadPath}
            onChange={(e) => onDownloadPathChange(e.target.value)}
            className="w-full px-3.5 py-2 text-xs font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-sky-500 transition-colors"
          />
        </div>

        {/* Run Action Bar */}
        <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <span className="text-xs text-slate-400">
            {extensionInstalled
              ? 'Ready to auto-login in 1 tab via Chrome Extension.'
              : 'Runs in 1 tab. Use the Chrome Extension or local Windows runner for VPN access.'}
          </span>

          <button
            type="submit"
            disabled={isRunning || !singleTabLaunchUrl}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isRunning ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Running...</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                <span>Auto Sign In &amp; Run</span>
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
};
