import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(moduleDir, '..');

function collectFilesRecursively(dirPath) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

export function validateBuiltAndroidHtml(html) {
  const errors = [];
  if (!html.includes('id="root"') && !html.includes("id='root'")) {
    errors.push('Built index.html is missing #root mount node.');
  }

  const absRefs = [...html.matchAll(/(?:src|href)=["'](\/assets\/[^"']+)["']/gi)].map((m) => m[1]);
  if (absRefs.length > 0) {
    errors.push(`Built index.html uses root-absolute asset URLs (${absRefs.join(', ')}) instead of ./assets/.`);
  }

  const relRefs = [...html.matchAll(/(?:src|href)=["'](\.\/assets\/[^"']+)["']/gi)].map((m) => m[1]);
  if (relRefs.length === 0) {
    errors.push('Built index.html does not reference any ./assets/ bundles.');
  }

  const cspMatch = html.match(
    /<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=(?:"([^"]*)"|'([^']*)')\s*\/?>/i,
  );
  const csp = cspMatch ? (cspMatch[1] ?? cspMatch[2] ?? '') : '';
  if (!csp) {
    errors.push('Built index.html is missing Content-Security-Policy meta tag.');
  } else {
    if (csp.includes('unsafe-eval')) {
      errors.push('Production Android CSP must not include unsafe-eval.');
    }
    const scriptSrcMatch = csp.match(/script-src\s+([^;]+)/i);
    const scriptSrc = scriptSrcMatch?.[1] ?? '';
    if (!scriptSrc || scriptSrc.includes('unsafe-inline')) {
      errors.push(`Production Android script-src must remain strict without unsafe-inline (found: "${scriptSrc}").`);
    }
    if (/\bws:\b|\bwss:\b/i.test(csp)) {
      errors.push('Production Android CSP must not allow ws: or wss: dev-server sockets.');
    }
    if (/localhost|127\.0\.0\.1|0\.0\.0\.0/i.test(csp)) {
      errors.push('Production Android CSP must not reference localhost/dev-server hosts.');
    }
  }

  if (/localhost:3000|127\.0\.0\.1:3000|@vite\/client/i.test(html)) {
    errors.push('Built index.html appears to reference Vite dev server.');
  }

  return errors;
}

export function prepareAndroidAssets(rootDir = projectRoot) {
  const sourceDistDir = path.join(rootDir, 'dist');
  const sourceIndexHtml = path.join(sourceDistDir, 'index.html');
  const targetDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'assets', 'dist');
  const errors = [];

  if (!fs.existsSync(sourceIndexHtml)) {
    errors.push(`Missing built renderer entry: ${path.relative(rootDir, sourceIndexHtml)}. Run vite build first.`);
    return { ok: false, fileCount: 0, totalBytes: 0, targetDir, errors };
  }

  const html = fs.readFileSync(sourceIndexHtml, 'utf8');
  errors.push(...validateBuiltAndroidHtml(html));

  if (errors.length > 0) {
    return { ok: false, fileCount: 0, totalBytes: 0, targetDir, errors };
  }

  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  fs.cpSync(sourceDistDir, targetDir, { recursive: true });

  const stagedFiles = collectFilesRecursively(targetDir);
  let totalBytes = 0;
  for (const filePath of stagedFiles) {
    totalBytes += fs.statSync(filePath).size;
  }

  return {
    ok: stagedFiles.length > 0,
    fileCount: stagedFiles.length,
    totalBytes,
    targetDir,
    errors: stagedFiles.length > 0 ? [] : ['Staged Android assets directory is empty.'],
  };
}

const isCliEntry =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCliEntry) {
  const result = prepareAndroidAssets();
  if (!result.ok) {
    console.error('[prepare-android-assets] FAILED:');
    for (const err of result.errors) {
      console.error(` - ${err}`);
    }
    process.exit(1);
  }
  const sizeKb = (result.totalBytes / 1024).toFixed(1);
  console.log(
    `[prepare-android-assets] OK: staged ${result.fileCount} files (${sizeKb} KB) into ${path.relative(projectRoot, result.targetDir)}`,
  );
}
