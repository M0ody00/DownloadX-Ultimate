// Local evidence report. No percentage is inferred from fixture tests.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const matrixFile = new URL('../docs/ACCEPTANCE-MATRIX.json', import.meta.url);
export function evaluateReadiness(matrix) {
  if (!matrix || !Array.isArray(matrix.items)) throw new Error('Malformed acceptance matrix');
  const categories = {
    offlineFixturePassed: 0,
    notCoveredByOfflineFixture: 0,
    windowsIntegratedItems: 0,
    productionCertifiedItems: 0,
  };
  const blockers = [];
  for (const feature of matrix.items) {
    if (feature.offlineTests === true) categories.offlineFixturePassed++;
    else categories.notCoveredByOfflineFixture++;
    if (feature.windowsIntegrated === true) categories.windowsIntegratedItems++;
    if (feature.productionCertified === true) categories.productionCertifiedItems++;
    else blockers.push({id: feature.id, feature: feature.feature, reason: feature.windowsIntegrated ? 'not production certified' : 'Windows integration or verification missing'});
  }
  const verified = Boolean(matrix.certified100PercentParity) && Boolean(matrix.windowsIntegrated) &&
    categories.productionCertifiedItems === matrix.items.length;
  return {
    schema: 1,
    target: matrix.benchmarkTarget,
    installedBaseline: matrix.installedBaseline,
    package: matrix.independentSourcePackage,
    totalFeatures: matrix.items.length,
    ...categories,
    windowsIntegrated: Boolean(matrix.windowsIntegrated),
    certified100PercentParity: verified,
    blockerCount: blockers.length,
    blockers,
    disclaimer: 'Independent local checks do not establish installed functionality or IDM parity. A fair Windows/IDM benchmark and browser/video tests are required.'
  };
}
export async function readReadiness(file=matrixFile) {
  return evaluateReadiness(JSON.parse(await fs.readFile(file,'utf8')));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const report = await readReadiness();
  if (process.argv.includes('--json')) console.log(JSON.stringify(report,null,2));
  else {
    console.log(`DownloadX verification: ${report.offlineFixturePassed}/${report.totalFeatures} feature entries have independent offline fixture coverage`);
    console.log(`Windows integrated entries: ${report.windowsIntegratedItems}/${report.totalFeatures}`);
    console.log(`Production certified entries: ${report.productionCertifiedItems}/${report.totalFeatures}`);
    console.log(`Open acceptance items: ${report.blockerCount}. 100% parity certified: ${report.certified100PercentParity}`);
    console.log(report.disclaimer);
  }
  if (process.argv.includes('--require-certified') && !report.certified100PercentParity) process.exitCode = 2;
}
