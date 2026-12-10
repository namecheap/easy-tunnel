/**
 * @type {import('lint-staged').Config}
 */
module.exports = {
  '*.js': ['eslint --fix', 'prettier --write'],
  '!(*.js)': 'prettier --ignore-unknown --write',
};
