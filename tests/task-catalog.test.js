const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const catalogsDir = path.join(__dirname, '..', 'data', 'task-catalogs');

test('organized task catalogs contain valid and unique task records', () => {
  const files = fs.readdirSync(catalogsDir).filter((file) => file.endsWith('.json')).sort();
  assert.equal(files.length, 2);

  const codes = new Set();
  const payoutRates = new Set();
  let taskCount = 0;

  for (const file of files) {
    const catalog = JSON.parse(fs.readFileSync(path.join(catalogsDir, file), 'utf8'));
    assert.equal(catalog.tasks.length, catalog.totalTasks);
    taskCount += catalog.tasks.length;

    for (const task of catalog.tasks) {
      assert.ok(!codes.has(task.code), `duplicate code ${task.code}`);
      codes.add(task.code);
      assert.ok(task.title);
      assert.ok(task.domain);
      assert.ok(task.prompt);
      assert.ok(task.writingGuidance);
      assert.ok(Array.isArray(task.options));
      assert.ok(Array.isArray(task.rules));
      assert.ok(task.payoutKES >= 65 && task.payoutKES <= 650);
      payoutRates.add(task.payoutKES);
      assert.ok(task.estMinutes > 0);
    }
  }

  assert.equal(taskCount, 600);
  assert.deepEqual([...payoutRates].sort((a, b) => a - b), [93, 110, 126, 416]);

  for (const file of files) {
    const catalog = JSON.parse(fs.readFileSync(path.join(catalogsDir, file), 'utf8'));
    const firstThreeTotal = catalog.tasks.slice(0, 3).reduce((total, task) => total + task.payoutUSD, 0);
    assert.ok(firstThreeTotal >= 9 && firstThreeTotal <= 10, `${catalog.catalogName} first three tasks must total $9-$10`);
  }
});
