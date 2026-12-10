'use strict';

const childProcess = require('child_process');

const reportError = err => {
  console.error(`cannot open the browser: ${err.message}`);
};

/**
 * Opens an http or https URL in the default browser, without a shell.
 * Returns false, and starts nothing, for any other value. Never throws: a missing opener (ENOENT) is
 * reported through `onError`. `spawn` and `platform` can be given for tests.
 */
function openInBrowser(url, { spawn = childProcess.spawn, platform = process.platform, onError = reportError } = {}) {
  let href;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    href = parsed.href;
  } catch {
    return false;
  }

  let command = 'xdg-open';
  let args = [href];
  if (platform === 'darwin') {
    command = 'open';
  } else if (platform === 'win32') {
    command = 'rundll32';
    args = ['url.dll,FileProtocolHandler', href];
  }

  try {
    const child = spawn(command, args, { shell: false, stdio: 'ignore', detached: true });
    child.on('error', onError);
    child.unref();
  } catch (err) {
    onError(err);
  }
  return true;
}

module.exports = openInBrowser;
