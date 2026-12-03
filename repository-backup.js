'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const { PersistentPdfRepository } =
  require('./persistent-pdf-repository');

const BACKUP_FORMAT = 'COVENANT_EVIDENCE_DESK_BACKUP';
const BACKUP_VERSION = 1;

const REQUIRED_FILES = [
  'original.pdf',
  'evidence.json',
  'metadata.json'
];

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function listFiles(directory, prefix = '') {
  const result = [];
  const entries = await fs.readdir(directory, {
    withFileTypes: true
  });

  for (const entry of entries) {
    const relative = prefix
      ? `${prefix}/${entry.name}`
      : entry.name;

    const fullPath = path.join(directory, entry.name);

    if (entry.isSymbolicLink()) {
      throw new Error(`Backup contains a symbolic link: ${relative}`);
    }

    if (entry.isDirectory()) {
      result.push(...await listFiles(fullPath, relative));
    } else if (entry.isFile()) {
      result.push(relative);
    } else {
      throw new Error(`Backup contains an unsupported entry: ${relative}`);
    }
  }

  return result.sort();
}

async function createBackup(repository, destination) {
  if (
    !repository ||
    typeof repository.documentsDirectory !== 'string'
  ) {
    throw new Error('An open persistent PDF repository is required.');
  }

  const target = path.resolve(destination);
  const parent = path.dirname(target);
  const temporary = `${target}.${randomUUID()}.tmp`;

  try {
    await fs.access(target);
    throw new Error('Backup destination already exists.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  await fs.mkdir(parent, { recursive: true });

  try {
    await fs.mkdir(temporary);

    const backupDocuments = path.join(temporary, 'documents');

    await fs.cp(
      repository.documentsDirectory,
      backupDocuments,
      { recursive: true, errorOnExist: true }
    );

    const documentEntries = await fs.readdir(
      backupDocuments,
      { withFileTypes: true }
    );

    const documents = [];

    for (const entry of documentEntries) {
      if (
        !entry.isDirectory() ||
        !/^[a-f0-9]{64}$/.test(entry.name)
      ) {
        throw new Error(
          `Unexpected repository entry: ${entry.name}`
        );
      }

      const documentId = entry.name;
      const directory = path.join(backupDocuments, documentId);
      const names = (await fs.readdir(directory)).sort();

      if (
        names.length !== REQUIRED_FILES.length ||
        !REQUIRED_FILES.every(name => names.includes(name))
      ) {
        throw new Error(
          `Document ${documentId} has an incomplete file set.`
        );
      }

      const files = [];

      for (const fileName of REQUIRED_FILES) {
        const bytes = await fs.readFile(
          path.join(directory, fileName)
        );

        files.push({
          name: fileName,
          sizeBytes: bytes.length,
          sha256: sha256(bytes)
        });
      }

      documents.push({
        documentId,
        files
      });
    }

    const manifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: new Date().toISOString(),
      documentCount: documents.length,
      documents
    };

    await fs.writeFile(
      path.join(temporary, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
      { flag: 'wx' }
    );

    await fs.rename(temporary, target);

    return {
      destination: target,
      documentCount: documents.length,
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION
    };
  } catch (error) {
    await fs.rm(temporary, {
      recursive: true,
      force: true
    });

    throw error;
  }
}

async function validateBackup(backupDirectory) {
  const root = path.resolve(backupDirectory);

  const manifestPath = path.join(root, 'manifest.json');
  const documentsPath = path.join(root, 'documents');

  const manifest = JSON.parse(
    await fs.readFile(manifestPath, 'utf8')
  );

  if (
    manifest.format !== BACKUP_FORMAT ||
    manifest.version !== BACKUP_VERSION ||
    !Array.isArray(manifest.documents) ||
    manifest.documentCount !== manifest.documents.length ||
    !Number.isFinite(Date.parse(manifest.createdAt))
  ) {
    throw new Error('Unsupported or invalid backup manifest.');
  }

  const expectedPaths = [];
  const seenIds = new Set();

  for (const document of manifest.documents) {
    const id = document.documentId;

    if (
      typeof id !== 'string' ||
      !/^[a-f0-9]{64}$/.test(id) ||
      seenIds.has(id) ||
      !Array.isArray(document.files)
    ) {
      throw new Error('Invalid or duplicate backup document entry.');
    }

    seenIds.add(id);

    if (
      document.files.length !== REQUIRED_FILES.length ||
      !REQUIRED_FILES.every(name =>
        document.files.some(file => file.name === name)
      )
    ) {
      throw new Error(`Incomplete backup file list for ${id}.`);
    }

    for (const file of document.files) {
      if (
        !REQUIRED_FILES.includes(file.name) ||
        !Number.isSafeInteger(file.sizeBytes) ||
        file.sizeBytes < 0 ||
        typeof file.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(file.sha256)
      ) {
        throw new Error(`Invalid backup file entry for ${id}.`);
      }

      const fullPath = path.join(
        documentsPath,
        id,
        file.name
      );

      const bytes = await fs.readFile(fullPath);

      if (
        bytes.length !== file.sizeBytes ||
        sha256(bytes) !== file.sha256
      ) {
        throw new Error(
          `Backup integrity verification failed: ${id}/${file.name}`
        );
      }

      expectedPaths.push(`${id}/${file.name}`);
    }
  }

  const actualPaths = await listFiles(documentsPath);

  expectedPaths.sort();

  if (
    actualPaths.length !== expectedPaths.length ||
    actualPaths.some((file, index) =>
      file !== expectedPaths[index]
    )
  ) {
    throw new Error(
      'Backup contains missing or unexpected document files.'
    );
  }

  return manifest;
}

async function restoreBackup(storageDirectory, backupDirectory) {
  const storage = path.resolve(storageDirectory);
  const backup = path.resolve(backupDirectory);

  const manifest = await validateBackup(backup);

  const parent = path.dirname(storage);
  const stage = path.join(
    parent,
    `.ced-restore-${randomUUID()}`
  );

  const activeDocuments = path.join(storage, 'documents');
  const stagedDocuments = path.join(stage, 'documents');

  const previousDocuments = path.join(
    parent,
    `.ced-previous-${randomUUID()}`
  );

  let previousMoved = false;
  let replacementInstalled = false;

  await fs.mkdir(parent, { recursive: true });
  await fs.mkdir(activeDocuments, { recursive: true });

  try {
    await fs.mkdir(stage);

    await fs.cp(
      path.join(backup, 'documents'),
      stagedDocuments,
      { recursive: true }
    );

    // Run the application's normal recovery checks against
    // the staged repository before touching active evidence.
    await PersistentPdfRepository.open({
      storageDirectory: stage
    });

    await fs.rename(activeDocuments, previousDocuments);
    previousMoved = true;

    try {
      await fs.rename(stagedDocuments, activeDocuments);
      replacementInstalled = true;
    } catch (error) {
      await fs.rename(previousDocuments, activeDocuments);
      previousMoved = false;
      throw error;
    }

    await fs.rm(previousDocuments, {
      recursive: true,
      force: true
    });

    previousMoved = false;

    return {
      restored: true,
      documentCount: manifest.documentCount,
      backupCreatedAt: manifest.createdAt
    };
  } catch (error) {
    if (previousMoved && !replacementInstalled) {
      try {
        await fs.rename(previousDocuments, activeDocuments);
        previousMoved = false;
      } catch (rollbackError) {
        throw new Error(
          `Restore failed and rollback also failed: ${rollbackError.message}`,
          { cause: error }
        );
      }
    }

    throw error;
  } finally {
    await fs.rm(stage, {
      recursive: true,
      force: true
    });
  }
}

module.exports = {
  createBackup,
  validateBackup,
  restoreBackup,
  BACKUP_FORMAT,
  BACKUP_VERSION
};
