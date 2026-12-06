import React, { useEffect, useRef } from 'react';
import { AlertCircle, CheckCircle2, Clock, Download, Trash2 } from 'lucide-react';
import type { LogEntry, RunStatus } from '../types/metabase';

interface ExecutionConsoleProps {
  sessionId: string | null;
  status: RunStatus;
  logs: LogEntry[];
  error?: string;
  loginUrl: string;
  reportUrl: string;
  downloadPath: string;
  onClearSession: () => void;
}

const STEPS = [
  { id: 'login', label: '1st Link Login', match: ['1st Link', 'Username', 'Password', 'Sign In', 'Logged In'] },
  { id: 'report', label: '2nd Link Load', match: ['2nd Link', 'Render Wait'] },
  { id: 'export', label: 'Export .xlsx', match: ['Export', 'Format', 'Confirm'] },
  { id: 'save', label: 'Saved', match: ['Saved'] },
];

function computeStepIndex(logs: LogEntry[], status: RunStatus): number {
  if (status === 'idle' && logs.length === 0) return -1;
  if (status === 'completed') return STEPS.length;
  let maxIdx = 0;
  for (const l of logs) {
    STEPS.forEach((step, idx) => {
      if (step.match.includes(l.step) && idx > maxIdx) {
        maxIdx = idx;
      }
    });
  }
  return maxIdx;
}

function formatLogTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

function buildStandalonePythonScript(
  loginUrl: string,
  reportUrl: string,
  downloadPath: string
): string {
  let urlPart = '/question/';
  try {
    urlPart = new URL(reportUrl).pathname || '/question/';
  } catch {
    urlPart = '/question/';
  }

  return `import getpass
import importlib.util
import os
import subprocess
import sys
import time


def ensure_selenium():
    if importlib.util.find_spec("selenium") is None:
        print("Installing selenium (first time only)...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "selenium"])


ensure_selenium()

from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

LOGIN_URL = ${JSON.stringify(loginUrl)}
REPORT_URL = ${JSON.stringify(reportUrl)}
URL_PART = ${JSON.stringify(urlPart)}
DOWNLOAD_DIR = ${JSON.stringify(downloadPath)}


def main():
    username = input("Metabase Username / Email: ").strip()
    password = getpass.getpass("Metabase Password (typing is hidden, press Enter): ")

    os.makedirs(DOWNLOAD_DIR, exist_ok=True)
    before_files = {
        os.path.join(DOWNLOAD_DIR, f): os.path.getmtime(os.path.join(DOWNLOAD_DIR, f))
        for f in os.listdir(DOWNLOAD_DIR)
        if f.lower().endswith(".xlsx")
    }

    chrome_options = Options()
    chrome_options.add_argument("--window-size=1440,900")
    chrome_options.add_experimental_option(
        "prefs",
        {
            "download.default_directory": DOWNLOAD_DIR,
            "download.prompt_for_download": False,
            "download.directory_upgrade": True,
        },
    )

    driver = webdriver.Chrome(options=chrome_options)
    wait = WebDriverWait(driver, 60)

    try:
        driver.execute_cdp_cmd(
            "Page.setDownloadBehavior",
            {"behavior": "allow", "downloadPath": DOWNLOAD_DIR},
        )

        print("Opening 1st Link (Login)...")
        driver.get(LOGIN_URL)
        wait.until(EC.visibility_of_element_located((By.NAME, "username"))).send_keys(username)
        wait.until(EC.visibility_of_element_located((By.NAME, "password"))).send_keys(password)
        wait.until(EC.element_to_be_clickable((By.XPATH, "//span[normalize-space()='Sign in']"))).click()
        wait.until(lambda d: "/auth/login" not in d.current_url)
        print("Logged in successfully.")

        print("Opening 2nd Link (Report)...")
        driver.get(REPORT_URL)
        wait.until(lambda d: URL_PART in d.current_url)
        wait.until(lambda d: d.execute_script("return document.readyState") == "complete")
        time.sleep(10)

        icon = wait.until(
            EC.presence_of_element_located(
                (By.CSS_SELECTOR, "svg.Icon-download[aria-label='download icon']")
            )
        )
        btn = icon.find_element(By.XPATH, "./ancestor::button[1]")
        driver.execute_script("arguments[0].scrollIntoView({block: 'center'});", btn)
        time.sleep(1)
        btn.click()

        wait.until(EC.element_to_be_clickable((By.XPATH, "//span[normalize-space()='.xlsx']"))).click()
        try:
            WebDriverWait(driver, 8).until(
                EC.element_to_be_clickable((By.XPATH, "//button[.//span[normalize-space()='Download']]"))
            ).click()
        except Exception:
            pass

        downloaded = None
        for _ in range(120):
            time.sleep(1)
            entries = os.listdir(DOWNLOAD_DIR)
            if any(f.lower().endswith(".crdownload") for f in entries):
                continue
            candidates = [
                os.path.join(DOWNLOAD_DIR, f)
                for f in entries
                if f.lower().endswith(".xlsx")
                and (
                    os.path.join(DOWNLOAD_DIR, f) not in before_files
                    or os.path.getmtime(os.path.join(DOWNLOAD_DIR, f))
                    > before_files[os.path.join(DOWNLOAD_DIR, f)]
                )
            ]
            if candidates:
                downloaded = max(candidates, key=os.path.getmtime)
                break

        if downloaded:
            print(f"Saved: {downloaded}")
        else:
            print("Download failed (timed out after 120s).")
    finally:
        driver.quit()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Error: {exc}")
    input("\\nPress Enter to close...")
`;
}

export const ExecutionConsole: React.FC<ExecutionConsoleProps> = ({
  sessionId,
  status,
  logs,
  error,
  loginUrl,
  reportUrl,
  downloadPath,
  onClearSession,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const activeStep = computeStepIndex(logs, status);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs.length]);

  const statusText =
    status === 'running'
      ? 'Running'
      : status === 'completed'
        ? 'Completed'
        : status === 'failed'
          ? 'Failed'
          : 'Ready';

  const needsLocalRunner = Boolean(
    error && (error.includes('403') || error.includes('Vercel') || error.includes('Backend server'))
  );

  const handleDownloadWindowsScript = () => {
    const content = buildStandalonePythonScript(loginUrl, reportUrl, downloadPath);
    const blob = new Blob([content], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'run_metabase.py';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-3.5">
          <h2 className="text-base font-semibold text-slate-100">Execution Logs</h2>
          <div className="flex items-center gap-3 text-xs">
            <span
              className={`font-medium ${
                status === 'completed'
                  ? 'text-emerald-400'
                  : status === 'failed'
                    ? 'text-rose-400'
                    : status === 'running'
                      ? 'text-sky-400'
                      : 'text-slate-400'
              }`}
            >
              {statusText}
            </span>
            {sessionId && status !== 'running' && (
              <button
                type="button"
                onClick={onClearSession}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-rose-300 bg-slate-800 border border-slate-700 rounded-md transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2">
          {STEPS.map((step, idx) => {
            const isDone = activeStep > idx || status === 'completed';
            const isCurrent = status === 'running' && activeStep === idx;
            return (
              <div
                key={step.id}
                className={`px-2.5 py-2 rounded-lg border text-xs flex items-center justify-between gap-1 ${
                  isDone
                    ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-300'
                    : isCurrent
                      ? 'bg-sky-950/40 border-sky-700/70 text-sky-200'
                      : 'bg-slate-950/60 border-slate-800 text-slate-500'
                }`}
              >
                <span className="truncate font-medium">{step.label}</span>
                {isDone ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : isCurrent ? (
                  <Clock className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                ) : null}
              </div>
            );
          })}
        </div>

        {error && (
          <div className="p-3.5 rounded-lg border border-rose-800/70 bg-rose-950/40 text-xs text-rose-200 space-y-2.5">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="leading-relaxed">{error}</div>
            </div>
            {needsLocalRunner && (
              <div className="pt-2.5 border-t border-rose-800/50 space-y-2.5">
                <div className="text-[11px] text-rose-100 leading-relaxed">
                  <strong>Fastest fix (no Python needed):</strong> Download the Chrome Extension, unzip it, open{' '}
                  <code className="text-sky-300">chrome://extensions</code> → enable <strong>Developer mode</strong> → click{' '}
                  <strong>Load unpacked</strong>, then refresh and click <strong>Auto Sign In &amp; Run</strong>.
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <a
                    href="/api/extension/download"
                    download="metabase-sheetflow-extension.zip"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Chrome Extension (.zip)</span>
                  </a>
                  <button
                    type="button"
                    onClick={handleDownloadWindowsScript}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download run_metabase.py</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div
          ref={scrollRef}
          className="h-[270px] overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-3 space-y-2 font-mono text-xs"
        >
          {logs.length === 0 ? (
            <div className="h-full flex items-center justify-center text-slate-500 font-sans text-xs text-center px-4">
              Click Run to open the login link, sign in, open the report link, and download the .xlsx file.
            </div>
          ) : (
            logs.map((entry) => {
              const levelColor =
                entry.level === 'success'
                  ? 'text-emerald-400'
                  : entry.level === 'error'
                    ? 'text-rose-400'
                    : 'text-sky-400';
              return (
                <div
                  key={entry.id}
                  className="grid grid-cols-[62px_84px_1fr] gap-2 items-start border-b border-slate-900 pb-1.5 last:border-none"
                >
                  <span className="text-slate-500 tabular-nums">
                    {formatLogTime(entry.timestamp)}
                  </span>
                  <span className={`font-semibold truncate ${levelColor}`}>{entry.step}</span>
                  <span className="text-slate-200 break-words">{entry.message}</span>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="text-xs text-slate-500 border-t border-slate-800 pt-2.5 flex justify-between">
        <span>{sessionId ? `Session ${sessionId.slice(0, 8)}` : 'Ready'}</span>
        <span className="tabular-nums">{logs.length} event(s)</span>
      </div>
    </section>
  );
};
