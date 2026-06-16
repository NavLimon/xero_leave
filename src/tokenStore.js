const fs = require('fs/promises');
const path = require('path');

const tokenPath = path.join(process.cwd(), 'tokens.json');

async function loadTokenSet() {
  try {
    const file = await fs.readFile(tokenPath, 'utf8');
    return JSON.parse(file);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }

    throw error;
  }
}

async function saveTokenSet(tokenSet) {
  await fs.writeFile(tokenPath, JSON.stringify(tokenSet, null, 2));
}

async function clearTokenSet() {
  try {
    await fs.unlink(tokenPath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
}

module.exports = {
  loadTokenSet,
  saveTokenSet,
  clearTokenSet
};
