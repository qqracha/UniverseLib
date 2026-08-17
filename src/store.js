const fs = require('node:fs/promises');
const path = require('node:path');

const EMPTY_STATE = {
  version: 1,
  games: [],
  candidates: [],
  ignoredPaths: [],
  scanRoots: [],
  lastScanAt: null,
};

class JsonStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = structuredClone(EMPTY_STATE);
    this.writeQueue = Promise.resolve();
  }

  async load() {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      this.state = { ...structuredClone(EMPTY_STATE), ...JSON.parse(raw) };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await this.save();
    }
    return this.snapshot();
  }

  snapshot() {
    return structuredClone(this.state);
  }

  async update(mutator) {
    const next = this.snapshot();
    const result = await mutator(next);
    this.state = next;
    await this.save();
    return result === undefined ? this.snapshot() : result;
  }

  async save() {
    const payload = JSON.stringify(this.state, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const temporary = `${this.filePath}.tmp`;
      await fs.writeFile(temporary, payload, 'utf8');
      await fs.rename(temporary, this.filePath);
    });
    return this.writeQueue;
  }
}

module.exports = { JsonStore, EMPTY_STATE };
