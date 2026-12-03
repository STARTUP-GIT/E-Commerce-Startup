/**
 * Flag-aware Prisma CLI argument parser.
 * Correctly identifies the Prisma subcommand even when global or command flags
 * (e.g. `--schema=prisma/`, `--schema prisma/`, `--config prisma.config.ts`)
 * appear before the subcommand.
 */

const VALUE_FLAGS = new Set([
  '--schema',
  '--config',
  '--url',
  '--preview-feature',
  '--from-schema-datamodel',
  '--from-schema-datasource',
  '--from-migrations',
  '--from-url',
  '--to-schema-datamodel',
  '--to-schema-datasource',
  '--to-migrations',
  '--to-url',
  '--shadow-database-url',
  '--name',
  '-n',
  '--file',
  '-f',
  '--port',
  '-p',
  '--browser',
  '-b',
  '--hostname',
]);

const OFFLINE_PRISMA_SUBCOMMANDS = new Set([
  'generate',
  'validate',
  'format',
  'version',
  'init',
]);

function parsePrismaArgs(argv = []) {
  let subcommand = '';
  let hasHelp = false;
  let hasVersion = false;

  for (let i = 0; i < argv.length; i++) {
    const raw = String(argv[i] || '');
    const lower = raw.toLowerCase();

    if (raw === '--') {
      break;
    }

    if (lower === '-h' || lower === '--help') {
      hasHelp = true;
      continue;
    }

    if (lower === '-v' || lower === '--version') {
      hasVersion = true;
      continue;
    }

    if (raw.startsWith('-')) {
      if (!raw.includes('=') && VALUE_FLAGS.has(lower)) {
        i += 1;
      }
      continue;
    }

    if (!subcommand) {
      subcommand = lower;
    }
  }

  return { subcommand, hasHelp, hasVersion };
}

function isOfflinePrismaCommand(argv = []) {
  const { subcommand, hasHelp, hasVersion } = parsePrismaArgs(argv);
  if (hasHelp) return true;
  if (!subcommand) return true;
  if (hasVersion && subcommand === 'version') return true;
  return OFFLINE_PRISMA_SUBCOMMANDS.has(subcommand);
}

module.exports = {
  VALUE_FLAGS,
  OFFLINE_PRISMA_SUBCOMMANDS,
  parsePrismaArgs,
  isOfflinePrismaCommand,
};
