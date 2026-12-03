'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');

const {
  PersistentPdfRepository,
  defaultStorageDirectory
} = require('./persistent-pdf-repository');

const {
  createBackup,
  validateBackup,
  restoreBackup
} = require('./repository-backup');

const storageDirectory = defaultStorageDirectory();
const documentsDirectory = path.join(storageDirectory, 'documents');
const backupDirectory = path.join(storageDirectory, 'backups');

function usage() {
  console.log(`
Covenant Evidence Desk — Repository Maintenance

Commands:

  node repository-maintenance.js backup
  node repository-maintenance.js backup "D:\\Backups\\CED-Backup"

  node repository-maintenance.js verify-backup "D:\\Backups\\CED-Backup"

  node repository-maintenance.js restore "D:\\Backups\\CED-Backup"

The default backup location is:
  ${backupDirectory}

Stop the application before creating or restoring backups.
`);
}

function serverIsRunning(port) {
  return new Promise(resolve => {
    const socket = net.createConnection({
      host: '127.0.0.1',
      port
    });

    socket.setTimeout(1000);

    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });

    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });

    socket.once('error', () => resolve(false));
  });
}

async function requireStoppedServer() {
  const port = Number(process.env.CED_PORT ?? 4176);

  if (await serverIsRunning(port)) {
    throw new Error(
      `The application appears to be running on port ${port}. Stop it first.`
    );
  }
}

async function main() {
  const [command, suppliedPath] = process.argv.slice(2);

  if (!command || command === '--help' || command === 'help') {
    usage();
    return;
  }

  if (command === 'backup') {
    await requireStoppedServer();

    const destination = suppliedPath
      ? path.resolve(suppliedPath)
      : path.join(
          backupDirectory,
          `CED-Backup-${new Date().toISOString().replace(/[:.]/g, '-')}`
        );

    const repository = await PersistentPdfRepository.open({
      storageDirectory
    });

    const result = await createBackup(
      repository,
      destination
    );

    console.log('BACKUP CREATED');
    console.log(`Location: ${result.destination}`);
    console.log(`Documents: ${result.documentCount}`);
    console.log(`Format version: ${result.version}`);
    return;
  }

  if (command === 'verify-backup') {
    if (!suppliedPath) {
      throw new Error('Supply the backup directory to verify.');
    }

    const manifest = await validateBackup(
      path.resolve(suppliedPath)
    );

    console.log('BACKUP VERIFIED');
    console.log(`Created: ${manifest.createdAt}`);
    console.log(`Documents: ${manifest.documentCount}`);
    console.log(`Format version: ${manifest.version}`);
    return;
  }

  if (command === 'restore') {
    if (!suppliedPath) {
      throw new Error('Supply the backup directory to restore.');
    }

    await requireStoppedServer();

    const result = await restoreBackup(
      storageDirectory,
      path.resolve(suppliedPath)
    );

    console.log('BACKUP RESTORED');
    console.log(`Documents: ${result.documentCount}`);
    console.log(`Backup created: ${result.backupCreatedAt}`);
    console.log('Restart the application to load the restored repository.');
    return;
  }

  usage();
  throw new Error(`Unknown maintenance command: ${command}`);
}

main().catch(error => {
  console.error('Maintenance operation failed:', error.message);
  process.exitCode = 1;
});
