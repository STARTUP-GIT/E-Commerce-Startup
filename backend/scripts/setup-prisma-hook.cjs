/**
 * Injects the AtlasBasket automatic tunnel hook into node_modules/prisma/build/index.js
 * so that any direct execution (e.g., `npx prisma migrate dev`, raw CLI, or other agents)
 * automatically checks and verifies the atlasbasket_dev database tunnel without manual
 * intervention, while skipping CI, Docker containers, and offline/help Prisma commands.
 */

const fs = require('fs');
const path = require('path');

const prismaIndexPath = path.resolve(__dirname, '../node_modules/prisma/build/index.js');

const HOOK_MARKER = '/* [AtlasBasket Auto-Tunnel Hook] */';
const HOOK_END_MARKER = '/* [/AtlasBasket Auto-Tunnel Hook] */';
const HOOK_VERSION_TAG = '/* [AtlasBasket Hook v3: flag-aware] */';

const HOOK_CODE = `${HOOK_MARKER}
${HOOK_VERSION_TAG}
try {
  const _fs = require('fs');
  const _path = require('path');
  const _isCi = ['1', 'true', 'yes'].includes(String(process.env.CI || '').toLowerCase());
  const _isDocker = ['1', 'true', 'yes'].includes(String(process.env.DOCKER_CONTAINER || '').toLowerCase()) || _fs.existsSync('/.dockerenv');
  const _isOffline = (() => {
    const _valFlags = new Set(['--schema', '--config', '--url', '--preview-feature', '--from-schema-datamodel', '--from-schema-datasource', '--from-migrations', '--from-url', '--to-schema-datamodel', '--to-schema-datasource', '--to-migrations', '--to-url', '--shadow-database-url', '--name', '-n', '--file', '-f', '--port', '-p', '--browser', '-b', '--hostname']);
    const _offCmds = new Set(['generate', 'validate', 'format', 'version', 'init']);
    const _args = process.argv.slice(2);
    let _sub = '';
    let _help = false;
    let _ver = false;
    for (let _i = 0; _i < _args.length; _i++) {
      const _a = String(_args[_i] || '');
      const _l = _a.toLowerCase();
      if (_a === '--') break;
      if (_l === '-h' || _l === '--help') { _help = true; continue; }
      if (_l === '-v' || _l === '--version') { _ver = true; continue; }
      if (_a.startsWith('-')) { if (!_a.includes('=') && _valFlags.has(_l)) _i++; continue; }
      if (!_sub) _sub = _l;
    }
    if (_help || !_sub) return true;
    if (_ver && _sub === 'version') return true;
    return _offCmds.has(_sub);
  })();
  if (!_isCi && !_isDocker && !_isOffline) {
    const _tunnelPath = _path.resolve(__dirname, '../../../scripts/dev-tunnel.cjs');
    if (_fs.existsSync(_tunnelPath)) {
      require(_tunnelPath).ensureSafeDevDatabaseSync();
    }
  }
} catch (_e) {
  console.error('[Prisma-Hook] Refusing to proceed without verified atlasbasket_dev tunnel:', _e && _e.message ? _e.message : _e);
  process.exit(1);
}
${HOOK_END_MARKER}
`;

function stripExistingHook(content) {
  if (!content.includes(HOOK_MARKER)) return content;
  if (content.includes(HOOK_END_MARKER)) {
    const start = content.indexOf(HOOK_MARKER);
    const end = content.indexOf(HOOK_END_MARKER) + HOOK_END_MARKER.length;
    return content.slice(0, start) + content.slice(end).replace(/^\r?\n+/, '');
  }
  const start = content.indexOf(HOOK_MARKER);
  const legacyEndToken = '} catch (_e) {}';
  const legacyEndIdx = content.indexOf(legacyEndToken, start);
  if (legacyEndIdx !== -1) {
    const after = legacyEndIdx + legacyEndToken.length;
    return content.slice(0, start) + content.slice(after).replace(/^\r?\n+/, '');
  }
  return content;
}

function installHook() {
  if (!fs.existsSync(prismaIndexPath)) {
    console.log('[Setup-Prisma-Hook] Prisma build index not found. Skipping hook injection.');
    return;
  }

  let content = fs.readFileSync(prismaIndexPath, 'utf8');
  if (content.includes(HOOK_VERSION_TAG)) {
    console.log('[Setup-Prisma-Hook] Flag-aware fail-closed hook is already installed in Prisma CLI.');
    return;
  }

  content = stripExistingHook(content);

  let updatedContent;
  if (content.startsWith('#!')) {
    const firstNewline = content.indexOf('\n');
    const shebang = content.slice(0, firstNewline + 1);
    const rest = content.slice(firstNewline + 1);
    updatedContent = `${shebang}${HOOK_CODE}\n${rest}`;
  } else {
    updatedContent = `${HOOK_CODE}\n${content}`;
  }

  fs.writeFileSync(prismaIndexPath, updatedContent, 'utf8');
  console.log('[Setup-Prisma-Hook] Successfully installed flag-aware fail-closed automatic tunnel hook into Prisma CLI.');
}

if (require.main === module) {
  installHook();
}

module.exports = { installHook };
