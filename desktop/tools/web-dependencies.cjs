'use strict';
const path = require('node:path').posix;

// Literal module, page, worker and URL dependencies. Computed URLs need manual
// review; this is a packaging contract, not proof that an unreferenced file is dead.
function webDependencies(name, source) {
  const references = [];
  if (/\.m?js$/.test(name)) {
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"](\.[^'"]+)['"]/g)) references.push(match[1]);
    for (const match of source.matchAll(/\bnew\s+(?:Worker|SharedWorker|URL)\s*\(\s*['"]([^'"]+)['"]/g)) {
      if (/\.(?:m?js|css|html)(?:[?#]|$)/.test(match[1])) references.push(match[1]);
    }
  } else if (/\.html$/.test(name)) {
    for (const match of source.matchAll(/<(?:script|link|iframe)\b[^>]*?\b(?:src|href)\s*=\s*['"]([^'"]+)['"]/gi)) references.push(match[1]);
  }
  const dependencies = references.filter(ref => !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref))
    .map(ref => ref.split(/[?#]/)[0]).filter(Boolean)
    .map(ref => path.normalize(ref.startsWith('/') ? ref.slice(1) : path.join(path.dirname(name), ref)));
  if (/\.html$/.test(name)) for (const match of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    dependencies.push(...webDependencies(name.replace(/\.html$/, '.js'), match[1]));
  }
  return [...new Set(dependencies)];
}
module.exports = {webDependencies};
