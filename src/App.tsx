import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  DEFAULT_DOWNLOAD_PATH,
  DEFAULT_LOGIN_URL,
  DEFAULT_REPORT_URL,
} from './data/defaultJobs';
import { AutomationPanel } from './components/AutomationPanel';
import { ExecutionConsole } from './components/ExecutionConsole';
import { GoogleSheetsPanel } from './components/GoogleSheetsPanel';
import { XlsxDataExplorer } from './components/XlsxDataExplorer';
import type {
  HealthInfo,
  LogEntry,
  ParsedReportResult,
  RunSessionState,
  RunStatus,
} from './types/metabase';

function toSafeHttpUrl(raw: string): URL | undefined {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed;
    }
  } catch {
    // Invalid URL
  }
  return undefined;
}

function buildSingleTabLaunchUrl(loginRaw: string, reportRaw: string): string | undefined {
  const loginParsed = toSafeHttpUrl(loginRaw);
  if (!loginParsed) return undefined;

  const reportParsed = toSafeHttpUrl(reportRaw);
  if (
    reportParsed &&
    reportParsed.origin === loginParsed.origin &&
    (loginParsed.pathname.includes('/auth/login') || loginParsed.searchParams.has('redirect'))
  ) {
    const combined = new URL(loginParsed.toString());
    combined.searchParams.set(
      'redirect',
      `${reportParsed.pathname}${reportParsed.search}${reportParsed.hash}`
    );
    return combined.toString();
  }

  return loginParsed.toString();
}

export default function App() {
  const [loginUrl, setLoginUrl] = useState(DEFAULT_LOGIN_URL);
  const [reportUrl, setReportUrl] = useState(DEFAULT_REPORT_URL);
  const [downloadPath, setDownloadPath] = useState(DEFAULT_DOWNLOAD_PATH);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [useEnvCredentials, setUseEnvCredentials] = useState(false);
  const [hasEnvCredentials, setHasEnvCredentials] = useState(false);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<RunStatus>('idle');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [runError, setRunError] = useState<string | undefined>(undefined);
  const [parsedReport, setParsedReport] = useState<ParsedReportResult | null>(null);
  const [extensionInstalled, setExtensionInstalled] = useState(
    () => typeof document !== 'undefined' && Boolean(document.documentElement.dataset.metabaseExtension)
  );

  const eventSourceRef = useRef<EventSource | null>(null);
  const singleTabLaunchUrl = buildSingleTabLaunchUrl(loginUrl, reportUrl);

  useEffect(() => {
    const checkExtensionFlag = () => {
      if (document.documentElement.dataset.metabaseExtension) {
        setExtensionInstalled(true);
      }
    };
    checkExtensionFlag();
    const onExtensionReady = () => setExtensionInstalled(true);
    window.addEventListener('metabase-extension-ready', onExtensionReady);
    const pollTimer = window.setInterval(checkExtensionFlag, 500);
    const stopPollTimer = window.setTimeout(() => window.clearInterval(pollTimer), 4000);

    const onWindowMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (!event.data || event.data.type !== 'METABASE_SHEETFLOW_EVENT') return;
      const msg = event.data.event as
        | { kind: 'log'; entry: LogEntry }
        | { kind: 'status'; status: RunStatus; error?: string };
      if (msg.kind === 'log') {
        setLogs((prev) => (prev.some((l) => l.id === msg.entry.id) ? prev : [...prev, msg.entry]));
      } else if (msg.kind === 'status') {
        setStatus(msg.status);
        if (msg.error) setRunError(msg.error);
      }
    };
    window.addEventListener('message', onWindowMessage);

    void (async () => {
      try {
        const res = await fetch('/api/health');
        if (!res.ok) return;
        const info = (await res.json()) as HealthInfo;
        setHasEnvCredentials(Boolean(info.hasEnvCredentials));
        if (info.hasEnvCredentials) {
          setUseEnvCredentials(true);
        }
      } catch {
        // Ignore health probe errors
      }
    })();

    return () => {
      window.clearInterval(pollTimer);
      window.clearTimeout(stopPollTimer);
      window.removeEventListener('metabase-extension-ready', onExtensionReady);
      window.removeEventListener('message', onWindowMessage);
      eventSourceRef.current?.close();
    };
  }, []);

  const handleClearSession = () => {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    if (sessionId) {
      void fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }).catch(
        () => {}
      );
    }
    setSessionId(null);
    setStatus('idle');
    setLogs([]);
    setRunError(undefined);
  };

  const handleRunAutomation = async () => {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;

    setStatus('running');
    setLogs([]);
    setRunError(undefined);

    const hasExtension =
      extensionInstalled || Boolean(document.documentElement.dataset.metabaseExtension);
    if (hasExtension) {
      setExtensionInstalled(true);
      const extSessionId = `ext-${Date.now().toString(36)}`;
      setSessionId(extSessionId);
      setLogs([
        {
          id: `start-${Date.now()}`,
          timestamp: new Date().toISOString(),
          level: 'info',
          step: 'Start',
          message: 'Starting Metabase auto-login via Chrome Extension (using your VPN Chrome)...',
        },
      ]);
      window.postMessage(
        {
          type: 'METABASE_SHEETFLOW_RUN',
          payload: {
            loginUrl,
            reportUrl,
            username,
            password,
          },
        },
        window.location.origin
      );
      return;
    }

    try {
      const res = await fetch('/api/runs', {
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
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to start Metabase automation.');
      }

      const newSessionId = String(data.sessionId);
      setSessionId(newSessionId);

      const es = new EventSource(`/api/runs/${encodeURIComponent(newSessionId)}/events`);
      eventSourceRef.current = es;

      es.addEventListener('snapshot', (evt) => {
        const state = JSON.parse((evt as MessageEvent).data) as RunSessionState;
        setLogs(state.logs ?? []);
        setStatus(state.status);
        setRunError(state.error);
        if (state.report) {
          setParsedReport(state.report);
        }
      });

      es.addEventListener('log', (evt) => {
        const entry = JSON.parse((evt as MessageEvent).data) as LogEntry;
        setLogs((prev) => (prev.some((l) => l.id === entry.id) ? prev : [...prev, entry]));
      });

      es.addEventListener('report', (evt) => {
        const report = JSON.parse((evt as MessageEvent).data) as ParsedReportResult;
        setParsedReport(report);
      });

      es.addEventListener('status', (evt) => {
        const payload = JSON.parse((evt as MessageEvent).data) as {
          status: RunStatus;
          error?: string;
        };
        setStatus(payload.status);
        setRunError(payload.error);
        if (payload.status !== 'running') {
          es.close();
          eventSourceRef.current = null;
        }
      });

      es.onerror = () => {
        es.close();
        eventSourceRef.current = null;
      };
    } catch (err) {
      setStatus('failed');
      setRunError(err instanceof Error ? err.message : 'Failed to start Metabase automation.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="border-b border-slate-800 bg-slate-950">
        <div className="max-w-[1040px] mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            Metabase SheetFlow
          </span>

          {singleTabLaunchUrl && (
            <a
              href={singleTabLaunchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open 1st Link</span>
            </a>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-[1040px] w-full mx-auto px-6 py-8 space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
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
            useEnvCredentials={useEnvCredentials}
            onUseEnvCredentialsChange={setUseEnvCredentials}
            hasEnvCredentials={hasEnvCredentials}
            extensionInstalled={extensionInstalled}
            singleTabLaunchUrl={singleTabLaunchUrl}
            status={status}
            onRunAutomation={() => void handleRunAutomation()}
          />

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

        <GoogleSheetsPanel
          parsedReport={parsedReport}
          onReportLoaded={setParsedReport}
        />

        <XlsxDataExplorer report={parsedReport} />
      </main>
    </div>
  );
}
