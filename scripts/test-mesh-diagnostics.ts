import {
  clearMeshDiagnostics,
  exportMeshDiagnosticsJson,
  getMeshDiagnostics,
  recordMeshDiagnostic,
} from '../src/core/meshDiagnostics';

function assert(value: boolean, label: string) {
  if (!value) throw new Error(\`FAIL: \${label}\`);
  console.log(\`PASS: \${label}\`);
}

clearMeshDiagnostics();
recordMeshDiagnostic({ event: 'peer_discovered', medium: 'nearby', result: 'ok', at: 1_000 });
recordMeshDiagnostic({ event: 'peer_discovered', medium: 'nearby', result: 'ok', at: 2_000 });
let rows = getMeshDiagnostics();
assert(rows.length === 1 && rows[0].count === 2, 'same five-minute event is aggregated');

const json = JSON.parse(exportMeshDiagnosticsJson()) as { schema: string; entries: unknown[] };
assert(json.schema === 'mesh-diagnostics-v1', 'export has a versioned schema');
assert(!JSON.stringify(json).match(/\"(?:peerId|deviceName|mailboxTag|messageId|payload|ssid|macAddress)\"\\s*:/i), 'export contains no peer, device, message or radio identifiers');

for (let i = 1; i <= 130; i += 1) {
  recordMeshDiagnostic({ event: 'agent_started', medium: 'nearby', result: 'info', at: i * 5 * 60 * 1000 });
}
rows = getMeshDiagnostics();
assert(rows.length === 120, 'diagnostic retention is hard-capped at 120 aggregate rows');
clearMeshDiagnostics();
assert(getMeshDiagnostics().length === 0, 'diagnostic log can be cleared');
console.log('ALL MESH DIAGNOSTIC CHECKS PASSED');
