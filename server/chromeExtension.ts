interface ZipEntry {
  name: string;
  content: Buffer;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoreZip(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const dataBuf = entry.content;
    const sum = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(sum, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(sum, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

const MANIFEST_JSON = JSON.stringify(
  {
    manifest_version: 3,
    name: 'Metabase SheetFlow Auto-Login',
    version: '1.0.1',
    description:
      'Opens 1st link in a single Chrome tab, fills email & password, clicks Sign in, and exports .xlsx using your active VPN.',
    permissions: ['tabs', 'scripting'],
    host_permissions: ['https://*/*', 'http://localhost:3000/*'],
    background: {
      service_worker: 'background.js',
    },
    content_scripts: [
      {
        matches: ['https://*.run.app/*', 'http://localhost:3000/*'],
        all_frames: true,
        js: ['bridge.js'],
        run_at: 'document_idle',
      },
    ],
  },
  null,
  2
);

const BRIDGE_JS = `(() => {
  document.documentElement.dataset.metabaseExtension = '1.0.1';
  window.dispatchEvent(new CustomEvent('metabase-extension-ready'));

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    if (!event.data || event.data.type !== 'METABASE_SHEETFLOW_RUN') return;
    chrome.runtime.sendMessage({
      type: 'START_METABASE_RUN',
      payload: event.data.payload,
    });
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || (message.kind !== 'log' && message.kind !== 'status')) return;
    window.postMessage(
      {
        type: 'METABASE_SHEETFLOW_EVENT',
        event: message,
      },
      window.location.origin
    );
  });
})();
`;

const BACKGROUND_JS = `function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendToApp(target, message) {
  if (!target || !target.tabId) return;
  const options = typeof target.frameId === 'number' ? { frameId: target.frameId } : undefined;
  chrome.tabs.sendMessage(target.tabId, message, options).catch(() => {
    chrome.tabs.sendMessage(target.tabId, message).catch(() => {});
  });
}

function emitLog(target, level, step, message) {
  sendToApp(target, {
    kind: 'log',
    entry: {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      step,
      message,
    },
  });
}

function emitStatus(target, status, error) {
  sendToApp(target, { kind: 'status', status, error });
}

function waitForTabComplete(tabId, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('Timed out waiting for Metabase page to load.'));
    }, timeoutMs);

    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        if (done) return;
        done = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };

    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError) return;
      if (tab && tab.status === 'complete' && !done) {
        done = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    });
  });
}

async function runAutomation(target, payload) {
  const { loginUrl, reportUrl, username, password } = payload || {};
  let loginParsed;
  let reportParsed;
  try {
    loginParsed = new URL(loginUrl);
    reportParsed = new URL(reportUrl);
  } catch {
    throw new Error('Invalid 1st Link or 2nd Link URL.');
  }

  if (
    (loginParsed.protocol !== 'https:' && loginParsed.protocol !== 'http:') ||
    (reportParsed.protocol !== 'https:' && reportParsed.protocol !== 'http:')
  ) {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  if (loginParsed.origin !== reportParsed.origin) {
    throw new Error('2nd Link host must match 1st Link host.');
  }
  if (!username || !password) {
    throw new Error('Email/Username and Password are required.');
  }

  emitLog(target, 'info', '1st Link', 'Opening Metabase login page in 1 Chrome tab...');
  const createdTab = await chrome.tabs.create({ url: loginParsed.toString(), active: true });
  const targetTabId = createdTab.id;
  if (!targetTabId) {
    throw new Error('Failed to open Chrome tab.');
  }

  await waitForTabComplete(targetTabId, 60000);
  await sleep(600);

  const currentTab = await chrome.tabs.get(targetTabId);
  if (currentTab.url && !currentTab.url.includes('/auth/login')) {
    emitLog(target, 'success', 'Logged In', 'Already signed in to Metabase.');
  } else {
    emitLog(target, 'info', 'Username', 'Filling email & password and clicking Sign in...');
    const [{ result: fillResult }] = await chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      args: [username, password],
      func: async (userVal, passVal) => {
        const sleepLocal = (ms) => new Promise((r) => setTimeout(r, ms));
        const setInput = (el, val) => {
          const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
          if (desc && desc.set) {
            desc.set.call(el, val);
          } else {
            el.value = val;
          }
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };

        let emailInput = null;
        let passInput = null;
        for (let i = 0; i < 40; i++) {
          emailInput = document.querySelector(
            "input[name='username'], input[type='email'], input[name='email'], input[placeholder*='email' i]"
          );
          passInput = document.querySelector("input[name='password'], input[type='password']");
          if (emailInput && passInput) break;
          await sleepLocal(400);
        }

        if (!emailInput || !passInput) {
          return { ok: false, error: 'Could not find Metabase email/password fields on this page.' };
        }

        emailInput.focus();
        setInput(emailInput, userVal);
        await sleepLocal(150);
        passInput.focus();
        setInput(passInput, passVal);
        await sleepLocal(250);

        const buttons = Array.from(document.querySelectorAll('button'));
        const signInBtn =
          buttons.find((b) => (b.innerText || '').trim().toLowerCase() === 'sign in') ||
          document.querySelector("button[type='submit']");

        if (!signInBtn) {
          return { ok: false, error: 'Could not find Sign in button.' };
        }

        signInBtn.click();
        return { ok: true };
      },
    });

    if (!fillResult || !fillResult.ok) {
      throw new Error((fillResult && fillResult.error) || 'Failed to fill Metabase login form.');
    }

    emitLog(target, 'info', 'Sign In', 'Clicked Sign in. Waiting for Metabase session...');
    let leftLogin = false;
    for (let i = 0; i < 60; i++) {
      await sleep(1000);
      const t = await chrome.tabs.get(targetTabId);
      if (t.url && !t.url.includes('/auth/login')) {
        leftLogin = true;
        break;
      }
    }

    if (!leftLogin) {
      throw new Error('Login timed out on /auth/login. Check your email and password.');
    }
    emitLog(target, 'success', 'Logged In', 'Signed in successfully.');
  }

  emitLog(target, 'info', '2nd Link', 'Opening report URL in the same tab...');
  await chrome.tabs.update(targetTabId, { url: reportParsed.toString() });
  await waitForTabComplete(targetTabId, 60000);

  emitLog(target, 'info', 'Render Wait', 'Waiting 10s for Metabase report to render...');
  await sleep(10000);

  const [{ result: exportResult }] = await chrome.scripting.executeScript({
    target: { tabId: targetTabId },
    func: async () => {
      const sleepLocal = (ms) => new Promise((r) => setTimeout(r, ms));
      let exportBtn = null;
      for (let i = 0; i < 30; i++) {
        const icon = document.querySelector("svg.Icon-download[aria-label='download icon']");
        exportBtn =
          (icon && icon.closest('button')) ||
          document.querySelector("button[aria-label*='Download'], button[aria-label*='Export']");
        if (exportBtn) break;
        await sleepLocal(500);
      }
      if (!exportBtn) {
        return { ok: false, error: 'Could not find Metabase Download icon button.' };
      }
      exportBtn.scrollIntoView({ block: 'center' });
      await sleepLocal(600);
      exportBtn.click();

      let xlsxSpan = null;
      for (let i = 0; i < 20; i++) {
        const spans = Array.from(document.querySelectorAll('span'));
        xlsxSpan = spans.find((s) => (s.textContent || '').trim() === '.xlsx');
        if (xlsxSpan) break;
        await sleepLocal(300);
      }
      if (!xlsxSpan) {
        return { ok: false, error: 'Could not find .xlsx export option.' };
      }
      xlsxSpan.click();

      await sleepLocal(500);
      const buttons = Array.from(document.querySelectorAll('button'));
      const confirmBtn = buttons.find((b) => (b.textContent || '').trim() === 'Download');
      if (confirmBtn) {
        confirmBtn.click();
      }
      return { ok: true };
    },
  });

  if (!exportResult || !exportResult.ok) {
    throw new Error((exportResult && exportResult.error) || 'Failed to trigger .xlsx download.');
  }

  emitLog(
    target,
    'success',
    'Saved',
    'Triggered .xlsx download in Chrome. Upload the downloaded file below to update Google Sheets.'
  );
  emitStatus(target, 'completed');
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || message.type !== 'START_METABASE_RUN') return;
  const target = {
    tabId: sender && sender.tab && sender.tab.id,
    frameId: sender && typeof sender.frameId === 'number' ? sender.frameId : undefined,
  };
  runAutomation(target, message.payload).catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    emitLog(target, 'error', 'Error', msg);
    emitStatus(target, 'failed', msg);
  });
});
`;

export function buildChromeExtensionZip(): Buffer {
  return buildStoreZip([
    { name: 'manifest.json', content: Buffer.from(MANIFEST_JSON, 'utf8') },
    { name: 'bridge.js', content: Buffer.from(BRIDGE_JS, 'utf8') },
    { name: 'background.js', content: Buffer.from(BACKGROUND_JS, 'utf8') },
  ]);
}
