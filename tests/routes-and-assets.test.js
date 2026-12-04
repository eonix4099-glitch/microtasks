const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const rootDir = path.resolve(__dirname, '..');

test('worker public assets stay synchronized with root HTML and vendor bundle', () => {
  const indexRoot = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const indexPublic = fs.readFileSync(path.join(rootDir, 'public', 'index.html'), 'utf8');
  const adminRoot = fs.readFileSync(path.join(rootDir, 'admin.html'), 'utf8');
  const adminPublic = fs.readFileSync(path.join(rootDir, 'public', 'admin.html'), 'utf8');
  const vendorPublic = path.join(rootDir, 'public', 'vendor', 'supabase.js');

  assert.equal(indexPublic, indexRoot);
  assert.equal(adminPublic, adminRoot);
  assert.ok(fs.existsSync(vendorPublic), 'public/vendor/supabase.js must exist');
  assert.ok(!indexRoot.includes('microtasks.kazipulse.workers.dev'), 'index.html must not hardcode workers.dev host');
});

test('Express server serves /, /admin, /admin.html, /invite/:code, /vendor/supabase.js, and health/config APIs', async () => {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: rootDir,
    env: {
      ...process.env,
      PORT: '0',
      SUPABASE_URL: process.env.SUPABASE_URL || 'https://example.supabase.co',
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || 'anon-test-key',
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || 'service-role-test-key',
      PAYSTACK_SECRET_KEY: process.env.PAYSTACK_SECRET_KEY || 'sk_test_00000000000000000000000000000000'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    const serverModulePort = await new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => reject(new Error(`Server startup timed out.\nstdout: ${stdout}\nstderr: ${stderr}`)), 8000);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        const match = /http:\/\/localhost:(\d+)/.exec(stdout);
        if (match) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Server exited early with code ${code}.\nstdout: ${stdout}\nstderr: ${stderr}`));
      });
    });

    // When PORT=0 is passed, server.js logs localhost:0 before listen or actual port; check if 0 -> fail cleanly if needed
    assert.ok(serverModulePort > 0, `Expected positive listening port, got ${serverModulePort}`);
    const baseUrl = `http://127.0.0.1:${serverModulePort}`;

    for (const route of ['/', '/admin', '/admin.html', '/invite', '/invite/KP-TEST123']) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      assert.match(res.headers.get('content-type') || '', /text\/html/);
    }

    const vendorRes = await fetch(`${baseUrl}/vendor/supabase.js`);
    assert.equal(vendorRes.status, 200);
    assert.match(vendorRes.headers.get('content-type') || '', /javascript/);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });

    const configRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(configRes.status, 200);
    const config = await configRes.json();
    assert.ok(config.supabaseUrl);
    assert.ok(config.supabaseAnonKey);

    const notFoundRes = await fetch(`${baseUrl}/api/unknown`);
    assert.equal(notFoundRes.status, 404);
    assert.match(notFoundRes.headers.get('content-type') || '', /application\/json/);
    assert.deepEqual(await notFoundRes.json(), { ok: false, error: 'API endpoint not found.' });
  } finally {
    child.kill();
  }
});
