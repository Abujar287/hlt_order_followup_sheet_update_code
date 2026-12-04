import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import type {
  HealthInfo,
  LogEntry,
  ParsedReportResult,
  RunSessionState,
  RunStatus,
} from './types/metabase';
import {
  DEFAULT_DOWNLOAD_PATH,
  DEFAULT_LOGIN_URL,
  DEFAULT_REPORT_URL,
} from './data/defaultJobs';
import { AutomationPanel } from './components/AutomationPanel';
import { ExecutionConsole } from './components/ExecutionConsole';
import { XlsxDataExplorer } from './components/XlsxDataExplorer';

export default function App() {
  const [health, setHealth] = useState<HealthInfo | null>(null);

  const [loginUrl, setLoginUrl] = useState(DEFAULT_LOGIN_URL);
  const [reportUrl, setReportUrl] = useState(DEFAULT_REPORT_URL);
  const [downloadPath, setDownloadPath] = useState(DEFAULT_DOWNLOAD_PATH);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [useEnvCredentials, setUseEnvCredentials] = useState(false);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<RunStatus>('idle');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [report, setReport] = useState<ParsedReportResult | null>(null);
  const [runError, setRunError] = useState<string | undefined>(undefined);

  const eventSourceRef = useRef<EventSource | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopLiveListeners = () => {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    fetch('/api/health')
      .then((res) => res.json())
      .then((data: HealthInfo) => {
        setHealth(data);
        if (data.hasEnvCredentials) {
          setUseEnvCredentials(true);
        }
      })
      .catch(() => {});

    return () => {
      stopLiveListeners();
    };
  }, []);

  const attachEventStream = (nextSessionId: string) => {
    stopLiveListeners();
    const es = new EventSource(`/api/runs/${nextSessionId}/events`);
    eventSourceRef.current = es;

    const applySnapshot = (snapshot: RunSessionState) => {
      setStatus(snapshot.status);
      setLogs(snapshot.logs);
      setReport(snapshot.report);
      setRunError(snapshot.error);
      if (snapshot.status !== 'running') {
        stopLiveListeners();
      }
    };

    es.addEventListener('snapshot', (ev) => {
      try {
        applySnapshot(JSON.parse((ev as MessageEvent).data) as RunSessionState);
      } catch {
        // Ignore
      }
    });

    es.addEventListener('log', (ev) => {
      try {
        const entry = JSON.parse((ev as MessageEvent).data) as LogEntry;
        setLogs((prev) => (prev.some((l) => l.id === entry.id) ? prev : [...prev, entry]));
      } catch {
        // Ignore
      }
    });

    es.addEventListener('report', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as ParsedReportResult;
        setReport(parsed);
      } catch {
        // Ignore
      }
    });

    es.addEventListener('status', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          status: RunStatus;
          error?: string;
        };
        setStatus(payload.status);
        setRunError(payload.error);
        if (payload.status !== 'running') {
          stopLiveListeners();
        }
      } catch {
        // Ignore
      }
    });

    // Fallback polling in case SSE is buffered by an upstream proxy
    pollTimerRef.current = window.setInterval(() => {
      fetch(`/api/runs/${nextSessionId}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((snapshot: RunSessionState | null) => {
          if (snapshot) {
            applySnapshot(snapshot);
          }
        })
        .catch(() => {});
    }, 2000);
  };

  const handleRun = async () => {
    setRunError(undefined);

    if (!useEnvCredentials && (!username.trim() || !password)) {
      setStatus('failed');
      setRunError('Please enter your Metabase username and password.');
      return;
    }

    setStatus('running');
    setLogs([]);
    setReport(null);

    try {
      const response = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          loginUrl,
          reportUrl,
          downloadPath,
          username,
          password,
          useEnvCredentials,
        }),
      });

      const payload = (await response.json()) as { sessionId?: string; error?: string };
      if (!response.ok || !payload.sessionId) {
        setStatus('failed');
        setRunError(payload.error || 'Failed to start automation.');
        return;
      }

      setSessionId(payload.sessionId);
      attachEventStream(payload.sessionId);
    } catch (err) {
      setStatus('failed');
      setRunError(err instanceof Error ? err.message : 'Network error.');
    }
  };

  const handleClearSession = async () => {
    eventSourceRef.current?.close();
    if (sessionId) {
      await fetch(`/api/sessions/${sessionId}`, { method: 'DELETE' }).catch(() => {});
    }
    setSessionId(null);
    setStatus('idle');
    setLogs([]);
    setReport(null);
    setRunError(undefined);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="border-b border-slate-800 bg-slate-950">
        <div className="max-w-[1200px] mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            Metabase Downloader
          </span>

          <button
            type="button"
            disabled={status === 'running'}
            onClick={handleRun}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{status === 'running' ? 'Running...' : 'Run'}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-6 py-6 space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7 flex flex-col">
            <div className="flex-1">
              <AutomationPanel
                loginUrl={loginUrl}
                onLoginUrlChange={setLoginUrl}
                reportUrl={reportUrl}
                onReportUrlChange={setReportUrl}
                downloadPath={downloadPath}
                onDownloadPathChange={setDownloadPath}
                username={username}
                onUsernameChange={setUsername}
                password={password}
                onPasswordChange={setPassword}
                hasEnvCredentials={Boolean(health?.hasEnvCredentials)}
                useEnvCredentials={useEnvCredentials}
                onUseEnvCredentialsChange={setUseEnvCredentials}
                isRunning={status === 'running'}
                onRun={handleRun}
              />
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col">
            <div className="flex-1">
              <ExecutionConsole
                sessionId={sessionId}
                status={status}
                logs={logs}
                error={runError}
                loginUrl={loginUrl}
                reportUrl={reportUrl}
                downloadPath={downloadPath}
                onClearSession={handleClearSession}
              />
            </div>
          </div>
        </div>

        <XlsxDataExplorer report={report} />
      </main>
    </div>
  );
}
