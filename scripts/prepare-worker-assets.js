const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const publicDir = path.join(root, 'public');
const vendorDir = path.join(publicDir, 'vendor');
const supabaseBundle = path.join(
  root,
  'node_modules',
  '@supabase',
  'supabase-js',
  'dist',
  'umd',
  'supabase.js'
);

fs.mkdirSync(vendorDir, { recursive: true });
fs.copyFileSync(path.join(root, 'index.html'), path.join(publicDir, 'index.html'));
fs.copyFileSync(path.join(root, 'admin.html'), path.join(publicDir, 'admin.html'));
fs.copyFileSync(path.join(root, 'withdrawal-history.html'), path.join(publicDir, 'withdrawal-history.html'));
fs.copyFileSync(supabaseBundle, path.join(vendorDir, 'supabase.js'));
