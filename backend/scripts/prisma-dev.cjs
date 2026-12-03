#!/usr/bin/env node
/**
 * AtlasBasket Prisma Development Wrapper
 *
 * Automatically ensures the remote development database tunnel is healthy
 * and verified against atlasbasket_dev before delegating database-touching
 * commands to the Prisma CLI.
 */

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { ensureSafeDevDatabase } = require('./dev-tunnel.cjs');
const { isOfflinePrismaCommand } = require('./prisma-args.cjs');

async function main() {
  const prismaArgs = process.argv.slice(2);

  if (!isOfflinePrismaCommand(prismaArgs)) {
    try {
      await ensureSafeDevDatabase();
    } catch (err) {
      console.error('[Prisma-Dev] Blocked (fail-closed):', err.message);
      process.exit(1);
    }
  }

  const prismaBuildIndex = path.resolve(__dirname, '../node_modules/prisma/build/index.js');

  let child;
  if (fs.existsSync(prismaBuildIndex)) {
    child = spawn(process.execPath, [prismaBuildIndex, ...prismaArgs], {
      stdio: 'inherit',
      cwd: path.resolve(__dirname, '..'),
    });
  } else {
    const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    child = spawn(npxBin, ['prisma', ...prismaArgs], {
      stdio: 'inherit',
      cwd: path.resolve(__dirname, '..'),
      shell: process.platform === 'win32',
    });
  }

  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
    } else {
      process.exit(code || 0);
    }
  });
}

main();
