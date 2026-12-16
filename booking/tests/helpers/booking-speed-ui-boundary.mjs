import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const changes = JSON.parse(readFileSync(new URL('./booking-speed-ui-delta.json', import.meta.url), 'utf8'));

// Undo only the reviewed data-loading changes for earlier UI snapshots.
export function beforeSpeedUi(path, source) {
  for (const [candidate, prior] of changes[path] ?? []) {
    assert.equal(source.split(candidate).length - 1, 1, 'exact data-loading change in ' + path);
    source = source.replace(candidate, () => prior);
  }
  return source;
}
