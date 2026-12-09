'use strict';

/**
 * @type {import('@commitlint/types').UserConfig}
 */
module.exports = {
  extends: ['@commitlint/config-conventional'],
  rules: { 'body-max-line-length': [2, 'always', 200] },
  // Dependabot writes long URLs and metadata into the commit body and footer.
  ignores: [message => /^Signed-off-by: dependabot\[bot\]/m.test(message)],
};
