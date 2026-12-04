import React, { useState } from 'react';
import { Eye, EyeOff, Play } from 'lucide-react';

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
  hasEnvCredentials: boolean;
  useEnvCredentials: boolean;
  onUseEnvCredentialsChange: (value: boolean) => void;
  isRunning: boolean;
  onRun: () => void;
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
  hasEnvCredentials,
  useEnvCredentials,
  onUseEnvCredentialsChange,
  isRunning,
  onRun,
}) => {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-5">
      <div className="space-y-4">
        <div className="border-b border-slate-800 pb-3.5">
          <h2 className="text-base font-semibold text-slate-100">
            Login &amp; Report Configuration
          </h2>
        </div>

        {/* 1st Link: Login URL */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="metabase-login-url"
              className="block text-xs font-medium text-slate-300"
            >
              1st Link (Login URL)
            </label>
            <a
              href={loginUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-sky-400 hover:text-sky-300 transition-colors"
            >
              Open in Browser
            </a>
          </div>
          <input
            id="metabase-login-url"
            type="url"
            value={loginUrl}
            onChange={(e) => onLoginUrlChange(e.target.value)}
            disabled={isRunning}
            className="w-full px-3.5 py-2 text-xs font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 transition-colors disabled:opacity-60"
          />
        </div>

        {/* Username & Password */}
        {hasEnvCredentials && (
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={useEnvCredentials}
              onChange={(e) => onUseEnvCredentialsChange(e.target.checked)}
              disabled={isRunning}
              className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-sky-500"
            />
            <span>Use server environment credentials</span>
          </label>
        )}

        {!useEnvCredentials && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="metabase-username"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Username / Email
              </label>
              <input
                id="metabase-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => onUsernameChange(e.target.value)}
                disabled={isRunning}
                placeholder="Enter username or email"
                className="w-full px-3.5 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500 transition-colors disabled:opacity-60"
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
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => onPasswordChange(e.target.value)}
                  disabled={isRunning}
                  placeholder="Enter password"
                  className="w-full pl-3.5 pr-10 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500 transition-colors disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 2nd Link: Target Question URL */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="metabase-report-url"
              className="block text-xs font-medium text-slate-300"
            >
              2nd Link (Target Report URL)
            </label>
            <a
              href={reportUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-sky-400 hover:text-sky-300 transition-colors"
            >
              Open in Browser
            </a>
          </div>
          <input
            id="metabase-report-url"
            type="url"
            value={reportUrl}
            onChange={(e) => onReportUrlChange(e.target.value)}
            disabled={isRunning}
            className="w-full px-3.5 py-2 text-xs font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 transition-colors disabled:opacity-60"
          />
        </div>

        {/* Download Path */}
        <div>
          <label
            htmlFor="metabase-download-path"
            className="block text-xs font-medium text-slate-300 mb-1.5"
          >
            Download Folder Path
          </label>
          <input
            id="metabase-download-path"
            type="text"
            value={downloadPath}
            onChange={(e) => onDownloadPathChange(e.target.value)}
            disabled={isRunning}
            className="w-full px-3.5 py-2 text-xs font-mono bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-sky-500 transition-colors disabled:opacity-60"
          />
        </div>
      </div>

      {/* Single Run Button */}
      <div className="pt-3 border-t border-slate-800 flex items-center justify-end">
        <button
          type="button"
          disabled={isRunning}
          onClick={onRun}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          <Play className="w-4 h-4" />
          <span>{isRunning ? 'Running...' : 'Run'}</span>
        </button>
      </div>
    </section>
  );
};
