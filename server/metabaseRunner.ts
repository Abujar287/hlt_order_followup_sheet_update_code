import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import type {
  LogEntry,
  LogLevel,
  ParsedReportResult,
} from '../src/types/metabase.ts';
import {
  isAddressPrivateOrReserved,
  resolveInsideDirectory,
  sanitizeXlsxFilename,
  validatePublicHttpUrl,
} from './security.ts';
import { parseXlsxFile } from './xlsxParser.ts';

export function findChromiumExecutable(): string | undefined {
  const envPath = process.env.CHROME_EXECUTABLE_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }

  const msPlaywrightDir = process.env.PLAYWRIGHT_BROWSERS_PATH || '/ms-playwright';
  if (fs.existsSync(msPlaywrightDir)) {
    const entries = fs.readdirSync(msPlaywrightDir);
    for (const entry of entries) {
      const headlessShell = path.join(
        msPlaywrightDir,
        entry,
        'chrome-headless-shell-linux64',
        'chrome-headless-shell'
      );
      if (fs.existsSync(headlessShell)) {
        return headlessShell;
      }
      const fullChrome = path.join(msPlaywrightDir, entry, 'chrome-linux', 'chrome');
      if (fs.existsSync(fullChrome)) {
        return fullChrome;
      }
    }
  }

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const winCandidates = [
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ...(localAppData
        ? [path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')]
        : []),
      path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
    const foundWin = winCandidates.find((candidate) => fs.existsSync(candidate));
    if (foundWin) return foundWin;
  }

  const systemCandidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  return systemCandidates.find((candidate) => fs.existsSync(candidate));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function snapshotXlsxFiles(downloadDir: string): Map<string, number> {
  const snapshot = new Map<string, number>();
  if (!fs.existsSync(downloadDir)) return snapshot;
  for (const name of fs.readdirSync(downloadDir)) {
    if (name.toLowerCase().endsWith('.xlsx')) {
      const fullPath = path.join(downloadDir, name);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isFile()) {
          snapshot.set(fullPath, stat.mtimeMs);
        }
      } catch {
        // Ignore transient stat race
      }
    }
  }
  return snapshot;
}

function createLog(level: LogLevel, step: string, message: string): LogEntry {
  return {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    level,
    step,
    message,
  };
}

function resolveDownloadFolder(
  requestedPath: string,
  sessionDir: string,
  onLog: (entry: LogEntry) => void
): { activeDownloadDir: string; isWindowsNative: boolean } {
  const trimmed = requestedPath.trim();
  const isWindowsHost = process.platform === 'win32';
  const looksLikeWindowsPath = /^[A-Za-z]:[\\/]/.test(trimmed);

  if (isWindowsHost && trimmed) {
    // Reject UNC paths and Windows system directories
    if (trimmed.startsWith('\\\\')) {
      throw new Error('UNC network paths are not allowed for download directory.');
    }
    const normalized = path.win32.resolve(trimmed);
    const lower = normalized.toLowerCase();
    if (
      lower.startsWith('c:\\windows') ||
      lower.startsWith('c:\\program files')
    ) {
      throw new Error('Cannot download into protected Windows system folders.');
    }
    fs.mkdirSync(normalized, { recursive: true });
    onLog(createLog('info', 'Download Path', `Using local Windows folder: ${normalized}`));
    return { activeDownloadDir: normalized, isWindowsNative: true };
  }

  const fallbackDir = resolveInsideDirectory(sessionDir, 'website');
  fs.mkdirSync(fallbackDir, { recursive: true });
  if (looksLikeWindowsPath) {
    onLog(
      createLog(
        'info',
        'Download Path',
        `Target path set to "${trimmed}". Running on Linux sandbox, saving to session folder (${fallbackDir}) for browser download.`
      )
    );
  }
  return { activeDownloadDir: fallbackDir, isWindowsNative: false };
}

export interface RunSingleReportInput {
  sessionId: string;
  sessionDir: string;
  loginUrl: string;
  reportUrl: string;
  downloadPath: string;
  username: string;
  password: string;
  headless?: boolean;
}

export interface AutomationCallbacks {
  onLog: (entry: LogEntry) => void;
  onReportParsed: (report: ParsedReportResult) => void;
}

export async function runSingleMetabaseDownload(
  input: RunSingleReportInput,
  callbacks: AutomationCallbacks
): Promise<void> {
  const { sessionId, sessionDir, loginUrl, reportUrl, downloadPath, username, password } = input;
  const { onLog, onReportParsed } = callbacks;

  // Validate both URLs against SSRF + enforce same Metabase host
  const validatedLogin = await validatePublicHttpUrl(loginUrl, '1st Link (Login URL)');
  const validatedReport = await validatePublicHttpUrl(reportUrl, '2nd Link (Report URL)');
  if (validatedReport.hostname !== validatedLogin.hostname) {
    throw new Error(
      `2nd Link host "${validatedReport.hostname}" must match 1st Link host "${validatedLogin.hostname}".`
    );
  }

  const { activeDownloadDir } = resolveDownloadFolder(downloadPath, sessionDir, onLog);
  const urlPart = validatedReport.parsed.pathname || '/question/';

  const executablePath = findChromiumExecutable();
  onLog(
    createLog(
      'info',
      'Browser Launch',
      executablePath
        ? `Launching headless Chromium (${path.basename(executablePath)})...`
        : 'Launching Playwright Chromium...'
    )
  );

  const useHeadless =
    typeof input.headless === 'boolean' ? input.headless : process.platform !== 'win32';

  let browser: Browser | null = null;

  try {
    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: useHeadless,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        ...(useHeadless ? ['--disable-gpu'] : ['--start-maximized']),
        '--disable-blink-features=AutomationControlled',
      ],
    });

    const context = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1440, height: 900 },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      extraHTTPHeaders: {
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    const page: Page = await context.newPage();
    page.setDefaultTimeout(60000);

    // Block internal/private requests inside browser context
    await page.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith('http://') || reqUrl.startsWith('https://')) {
        try {
          const host = new URL(reqUrl).hostname.toLowerCase();
          if (
            host === 'localhost' ||
            host.endsWith('.local') ||
            host.endsWith('.internal') ||
            (net.isIP(host) !== 0 && isAddressPrivateOrReserved(host))
          ) {
            return route.abort();
          }
        } catch {
          return route.abort();
        }
      }
      return route.continue();
    });

    // Configure Chrome CDP download behavior into activeDownloadDir
    const cdpSession = await context.newCDPSession(page);
    await cdpSession.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: activeDownloadDir,
    });

    // Step 1: Open 1st Link (Login URL) & Enter Username + Password
    onLog(createLog('info', '1st Link', `Opening login page: ${loginUrl}`));
    const loginResponse = await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const loginStatus = loginResponse?.status() ?? 0;
    if (loginStatus === 403) {
      const snippet = await page.evaluate(() => document.body?.innerText?.trim().slice(0, 140) || '').catch(() => '');
      throw new Error(
        `Metabase returned HTTP 403 Forbidden (${snippet || 'nginx'}) because this preview backend runs on Google Cloud without your PC's Home_Office_VPN. Click "Download run_metabase.py" below or run start_windows.bat on your Windows PC so Chrome uses your VPN and saves to ${downloadPath}.`
      );
    }
    if (loginStatus >= 400) {
      throw new Error(`1st Link returned HTTP ${loginStatus} when opening ${loginUrl}.`);
    }

    const usernameInput = page
      .locator(
        "input[name='username'], [name='username'], input[type='email'], input[name='email'], input[placeholder*='email' i]"
      )
      .first();
    await usernameInput.waitFor({ state: 'visible', timeout: 30000 });
    await usernameInput.fill(username);
    onLog(createLog('info', 'Username', 'Entered username.'));

    const passwordInput = page
      .locator("input[name='password'], [name='password'], input[type='password']")
      .first();
    await passwordInput.waitFor({ state: 'visible', timeout: 15000 });
    await passwordInput.fill(password);
    onLog(createLog('info', 'Password', 'Entered password (redacted).'));

    const signInBtn = page.locator("xpath=//span[normalize-space()='Sign in']").first();
    if (await signInBtn.isVisible().catch(() => false)) {
      await signInBtn.click({ timeout: 15000 });
    } else {
      await page.locator("button[type='submit'], button:has-text('Sign in')").first().click({ timeout: 15000 });
    }
    onLog(createLog('info', 'Sign In', "Clicked 'Sign in'. Waiting to leave /auth/login..."));

    try {
      await page.waitForFunction(
        () => !window.location.pathname.includes('/auth/login'),
        undefined,
        { timeout: 60000 }
      );
    } catch {
      const errorText = await page
        .locator('[role="alert"], .Form-error, .text-error, [class*="error"]')
        .first()
        .innerText()
        .catch(() => '');
      throw new Error(
        errorText
          ? `Login failed on /auth/login: ${errorText.trim()}`
          : 'Login timed out waiting to leave /auth/login. Verify username and password.'
      );
    }

    onLog(createLog('success', 'Logged In', `Login succeeded (${page.url()}).`));

    // Step 2: Snapshot existing .xlsx files & open 2nd Link
    const beforeFiles = snapshotXlsxFiles(activeDownloadDir);
    onLog(createLog('info', '2nd Link', `Opening report URL: ${reportUrl}`));
    const reportResponse = await page.goto(reportUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const reportStatus = reportResponse?.status() ?? 0;
    if (reportStatus === 403) {
      throw new Error(`2nd Link returned HTTP 403 Forbidden for ${reportUrl}.`);
    }
    if (reportStatus >= 400) {
      throw new Error(`2nd Link returned HTTP ${reportStatus} when opening ${reportUrl}.`);
    }

    await page.waitForFunction(
      (expectedPart: string) =>
        window.location.href.includes(expectedPart) && document.readyState === 'complete',
      urlPart,
      { timeout: 60000 }
    );
    onLog(createLog('info', 'Render Wait', 'Page loaded. Waiting 10s for Metabase report rendering...'));
    await sleep(10000);

    // Step 3: Click download icon -> .xlsx -> Download
    const iconLocator = page.locator("svg.Icon-download[aria-label='download icon']").first();
    let exportBtn = iconLocator.locator('xpath=./ancestor::button[1]');
    if (!(await exportBtn.isVisible().catch(() => false))) {
      exportBtn = page
        .locator("button:has(svg.Icon-download), button[aria-label*='Download'], button[aria-label*='Export']")
        .first();
    }
    await exportBtn.waitFor({ state: 'visible', timeout: 30000 });
    await exportBtn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await sleep(1000);
    await exportBtn.click({ timeout: 15000 });
    onLog(createLog('info', 'Export', 'Download clicked'));

    const xlsxOption = page.locator("xpath=//span[normalize-space()='.xlsx']").first();
    await xlsxOption.waitFor({ state: 'visible', timeout: 20000 });
    await xlsxOption.click({ timeout: 15000 });
    onLog(createLog('info', 'Format', "Selected '.xlsx'"));

    const finalDownloadBtn = page.locator("xpath=//button[.//span[normalize-space()='Download']]").first();
    if (await finalDownloadBtn.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false)) {
      await finalDownloadBtn.click({ timeout: 15000 });
      onLog(createLog('info', 'Confirm', 'Clicked Download button. Waiting for file...'));
    }

    // Step 4: Poll up to 120s for .xlsx completion with zero .crdownload
    let downloadedFile: string | null = null;
    for (let sec = 0; sec < 120; sec++) {
      await sleep(1000);
      const entries = fs.existsSync(activeDownloadDir) ? fs.readdirSync(activeDownloadDir) : [];
      if (entries.some((name) => name.toLowerCase().endsWith('.crdownload'))) {
        continue;
      }

      const candidates: Array<{ file: string; mtimeMs: number }> = [];
      for (const name of entries) {
        if (!name.toLowerCase().endsWith('.xlsx')) continue;
        const fullPath = path.join(activeDownloadDir, name);
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile() || stat.size === 0) continue;
          const prevMtime = beforeFiles.get(fullPath);
          if (prevMtime === undefined || stat.mtimeMs > prevMtime + 1) {
            candidates.push({ file: fullPath, mtimeMs: stat.mtimeMs });
          }
        } catch {
          // Ignore transient stat race
        }
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
        downloadedFile = candidates[0].file;
        break;
      }
    }

    if (!downloadedFile) {
      onLog(createLog('error', 'Download Failed', 'Download failed (timed out after 120s).'));
      throw new Error('Download failed after waiting 120 seconds.');
    }

    const filename = sanitizeXlsxFilename(path.basename(downloadedFile));
    // Also copy into session output folder if downloaded to Windows path so browser Download button works
    const sessionOutputDir = resolveInsideDirectory(sessionDir, 'output');
    fs.mkdirSync(sessionOutputDir, { recursive: true });
    const sessionDownloadCopy = resolveInsideDirectory(sessionOutputDir, filename);
    fs.copyFileSync(downloadedFile, sessionDownloadCopy);

    onLog(createLog('success', 'Saved', `Saved: ${downloadedFile}`));

    const sheets = await parseXlsxFile(downloadedFile);
    const stat = fs.statSync(downloadedFile);
    onReportParsed({
      jobId: 'metabase-report',
      label: filename,
      targetFilename: filename,
      savedPath: downloadedFile,
      fileSizeBytes: stat.size,
      downloadedAt: new Date().toISOString(),
      sheets,
      downloadUrl: `/api/sessions/${sessionId}/download/${encodeURIComponent(filename)}`,
    });
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
      onLog(createLog('info', 'Cleanup', 'Browser closed cleanly.'));
    }
  }
}

export function createSessionWorkspaceDir(sessionId: string): string {
  const rootTemp = path.join(os.tmpdir(), 'metabase-sheetflow-sessions');
  fs.mkdirSync(rootTemp, { recursive: true });
  const sessionDir = resolveInsideDirectory(rootTemp, sessionId);
  fs.mkdirSync(sessionDir, { recursive: true });
  return sessionDir;
}
