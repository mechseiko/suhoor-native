// Minimal JSX/JS syntax checker for this repo, using the Babel that ships with
// react-native. Prints OK/FAIL per file and exits non-zero if any file fails.
const fs = require('fs');
const path = require('path');

const root = process.env.SUHOOR_ROOT || 'C:\\suhoor\\suhoor-native';
let parser;
try {
  parser = require(path.join(root, 'node_modules', '@babel', 'parser'));
} catch (e) {
  console.error('Could not load @babel/parser from', root, e.message);
  process.exit(2);
}

const files = process.argv.slice(2);
let failed = 0;

for (const rel of files) {
  const file = path.isAbsolute(rel) ? rel : path.join(root, rel);
  try {
    const code = fs.readFileSync(file, 'utf8');
    parser.parse(code, {
      sourceType: 'unambiguous',
      plugins: ['jsx', 'typescript', 'classProperties', 'objectRestSpread', 'optionalChaining', 'nullishCoalescingOperator'],
    });
    console.log('OK  ', rel);
  } catch (error) {
    failed += 1;
    console.log('FAIL', rel, '->', error.message);
  }
}

process.exit(failed ? 1 : 0);
