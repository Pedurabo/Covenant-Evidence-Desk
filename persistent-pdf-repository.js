'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const {
  PdfRepository,
  MAX_REPOSITORY_BYTES
} = require('./pdf-repository');

function defaultStorageDirectory() {
  const local = process.env.LOCALAPPDATA ||
    path.join(os.homedir(), 'AppData', 'Local');

  return path.join(local, 'CovenantEvidenceDesk');
}

function fingerprint(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

class PersistentPdfRepository extends PdfRepository {
  constructor(storageDirectory) {
    super();

    this.storageDirectory = storageDirectory;
    this.documentsDirectory = path.join(
      storageDirectory,
      'documents'
    );

    this.persistenceImporting = false;
  }

  static async open(options = {}) {
    const storageDirectory = path.resolve(
      options.storageDirectory || defaultStorageDirectory()
    );

    const repository = new PersistentPdfRepository(
      storageDirectory
    );

    await fs.mkdir(repository.documentsDirectory, {
      recursive: true
    });

    await repository.recover();

    return repository;
  }

  async recover() {
    const entries = await fs.readdir(
      this.documentsDirectory,
      { withFileTypes: true }
    );

    for (const entry of entries) {
      if (!entry.isDirectory() ||
          !/^[a-f0-9]{64}$/.test(entry.name)) {
        continue;
      }

      const documentId = entry.name;
      const directory = path.join(
        this.documentsDirectory,
        documentId
      );

      try {
        const [metadataText, original, evidenceText] =
          await Promise.all([
            fs.readFile(
              path.join(directory, 'metadata.json'),
              'utf8'
            ),
            fs.readFile(
              path.join(directory, 'original.pdf')
            ),
            fs.readFile(
              path.join(directory, 'evidence.json'),
              'utf8'
            )
          ]);

        const metadata = JSON.parse(metadataText);
        const evidence = JSON.parse(evidenceText);

        const actualFingerprint = fingerprint(original);

        if (
          actualFingerprint !== documentId ||
          metadata.documentId !== documentId ||
          metadata.fingerprint !== documentId ||
          evidence.fingerprint !== documentId ||
          evidence.sizeBytes !== original.length ||
          metadata.sizeBytes !== original.length
        ) {
          throw new Error('Document fingerprint or size mismatch.');
        }

        if (
          typeof metadata.name !== 'string' ||
          !metadata.name.toLowerCase().endsWith('.pdf') ||
          !Array.isArray(metadata.filenames) ||
          metadata.filenames.length === 0 ||
          !metadata.filenames.every(
            name => typeof name === 'string' &&
              name.length > 0 &&
              name.length <= 255 &&
              !/[\\/\x00-\x1f\x7f]/.test(name) &&
              /\.pdf$/i.test(name)
          ) ||
          !Array.isArray(evidence.pages) ||
          evidence.pageCount !== evidence.pages.length ||
          !Number.isInteger(evidence.extractedPages) ||
          !Number.isInteger(evidence.evidenceGaps) ||
          evidence.extractedPages + evidence.evidenceGaps !==
            evidence.pageCount
        ) {
          throw new Error('Invalid document metadata or evidence structure.');
        }

        if (
          this.totalBytes + original.length >
          MAX_REPOSITORY_BYTES
        ) {
          throw new Error('Recovered repository exceeds capacity.');
        }

        const record = this.register.register(
          metadata.name,
          original
        );

        const storedRecord = this.register.records.get(documentId);

        storedRecord.filenames = [...metadata.filenames];
        storedRecord.importedAt = metadata.importedAt;

        if (
          !Number.isFinite(Date.parse(metadata.importedAt))
        ) {
          throw new Error('Invalid document import timestamp.');
        }

        this.sources.set(documentId, {
          bytes: Buffer.from(original),
          extraction: evidence
        });

        this.totalBytes += original.length;

      } catch (error) {
        throw new Error(
          `Persistent repository recovery failed for ${documentId}: ${error.message}`,
          { cause: error }
        );
      }
    }
  }

  async writeNewDocument(documentId, metadata, source) {
    const temporaryDirectory = path.join(
      this.documentsDirectory,
      `.${documentId}.${randomUUID()}.tmp`
    );

    const finalDirectory = path.join(
      this.documentsDirectory,
      documentId
    );

    try {
      await fs.mkdir(temporaryDirectory);

      const writes = await Promise.allSettled([
        fs.writeFile(
          path.join(temporaryDirectory, 'original.pdf'),
          source.bytes,
          { flag: 'wx' }
        ),
        fs.writeFile(
          path.join(temporaryDirectory, 'evidence.json'),
          JSON.stringify(source.extraction),
          { flag: 'wx' }
        ),
        fs.writeFile(
          path.join(temporaryDirectory, 'metadata.json'),
          JSON.stringify(metadata, null, 2),
          { flag: 'wx' }
        )
      ]);

      const failedWrite = writes.find(
        result => result.status === 'rejected'
      );

      if (failedWrite) {
        throw failedWrite.reason;
      }

      await fs.rename(
        temporaryDirectory,
        finalDirectory
      );

    } catch (error) {
      await fs.rm(temporaryDirectory, {
        recursive: true,
        force: true
      });

      throw error;
    }
  }

  async updateMetadata(documentId, metadata) {
    const directory = path.join(
      this.documentsDirectory,
      documentId
    );

    const temporaryFile = path.join(
      directory,
      `.metadata.${randomUUID()}.tmp`
    );

    try {
      await fs.writeFile(
        temporaryFile,
        JSON.stringify(metadata, null, 2),
        { flag: 'wx' }
      );

      await fs.rename(
        temporaryFile,
        path.join(directory, 'metadata.json')
      );

    } catch (error) {
      await fs.rm(temporaryFile, { force: true });
      throw error;
    }
  }

  async import(name, bytes) {
    if (this.persistenceImporting) {
      throw new Error('Another PDF import is in progress.');
    }

    this.persistenceImporting = true;

    let documentId = null;
    let previousRecord = null;
    let wasExisting = false;

    try {
      if (Buffer.isBuffer(bytes)) {
        documentId = fingerprint(bytes);
        wasExisting = this.sources.has(documentId);

        if (wasExisting) {
          previousRecord = this.register.get(documentId);
        }
      }

      const result = await super.import(name, bytes);

      documentId = result.documentId;

      const storedRecord = this.register.get(documentId);
      const source = this.sources.get(documentId);

      const metadata = {
        documentId,
        name: storedRecord.name,
        filenames: storedRecord.filenames,
        format: storedRecord.format,
        fingerprint: storedRecord.fingerprint,
        sizeBytes: storedRecord.sizeBytes,
        importedAt: storedRecord.importedAt
      };

      try {
        if (wasExisting) {
          await this.updateMetadata(documentId, metadata);
        } else {
          await this.writeNewDocument(
            documentId,
            metadata,
            source
          );
        }
      } catch (error) {
        if (wasExisting) {
          this.register.records.set(
            documentId,
            previousRecord
          );
        } else {
          this.register.records.delete(documentId);
          this.sources.delete(documentId);
          this.totalBytes -= source.bytes.length;
        }

        throw new Error(
          `PDF persistence failed; import rolled back: ${error.message}`,
          { cause: error }
        );
      }

      return result;

    } finally {
      this.persistenceImporting = false;
    }
  }
}

module.exports = {
  PersistentPdfRepository,
  defaultStorageDirectory
};
