const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const storePath = path.join(process.cwd(), 'data.json');

const defaultStore = {
  users: [
    {
      id: 'manager',
      name: 'Test Manager',
      role: 'manager',
      staffId: null
    }
  ],
  staff: [],
  leaveRequests: []
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

async function readStore() {
  try {
    const file = await fs.readFile(storePath, 'utf8');
    const parsed = JSON.parse(file);

    return {
      users: parsed.users || defaultStore.users,
      staff: parsed.staff || [],
      leaveRequests: parsed.leaveRequests || []
    };
  } catch (error) {
    if (error.code === 'ENOENT') {
      return clone(defaultStore);
    }

    throw error;
  }
}

async function writeStore(store) {
  await fs.writeFile(storePath, JSON.stringify(store, null, 2));
}

function newId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

async function updateStore(mutator) {
  const store = await readStore();
  const result = await mutator(store);
  await writeStore(store);
  return result;
}

module.exports = {
  readStore,
  updateStore,
  newId
};
