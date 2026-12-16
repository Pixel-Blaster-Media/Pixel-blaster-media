import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';
import postcss from 'postcss';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('precision presentation is opt-in at the application route shells', () => {
  for (const route of ['auth', 'book', 'portal', 'admin']) {
    assert.match(read(`app/${route}/layout.tsx`), /className="[^"]*pixel-app-skin/);
  }
  for (const file of ['app/page.tsx', 'app/not-found.tsx']) {
    assert.match(read(file), /className="[^"]*pixel-app-skin/);
  }
  assert.doesNotMatch(read('app/layout.tsx'), /className="[^"]*pixel-app-skin/);
  assert.match(read('app/layout.tsx'), /import "\.\/precision-skin.css"/);
});

test('nonsemantic panel wrappers opt in without changing control geometry', () => {
  for (const p of ['app/book/_components/BookingTotalBar.tsx', 'app/admin/calendar/CalendarWeekView.tsx', 'app/admin/bookings/[id]/BookingWorkspaceTabs.tsx']) {
    assert.match(read(p), /precision-panel/);
  }
});

test('every skin rule is scoped; no behavior, semantic-color or overflow suppression overrides', () => {
  const file = new URL('../app/precision-skin.css', import.meta.url);
  assert.ok(existsSync(file), 'The application skin must exist');
  assert.match(read('app/precision-skin.css'), /\.pixel-app-skin \[role="dialog"\]/);
  const root = postcss.parse(readFileSync(file, 'utf8'));
  root.walkRules(rule => {
    for (const selector of rule.selectors) assert.ok(selector.includes('.pixel-app-skin'), selector);
    assert.doesNotMatch(rule.selector, /(?:red-|amber-|emerald-|sourceColor|data-kind|text-white)/);
  });
  const shootDisplay = new Map([
    ['.pixel-app-skin .precision-shoot-summary > div:first-child', 'flex'],
    ['.pixel-app-skin .precision-shoot-heading :is(a, button)', 'inline-flex'],
  ]);
  root.walkDecls(decl => {
    // The shoot-only polish may align existing summary/action elements. No
    // visibility suppression or global layout override is allowed.
    if (decl.prop === 'display' && shootDisplay.has(decl.parent.selector)) {
      assert.equal(decl.value, shootDisplay.get(decl.parent.selector));
      return;
    }
    assert.ok(!['display', 'visibility', 'pointer-events', 'position', 'z-index', 'overflow', 'overflow-x', 'overflow-y'].includes(decl.prop), decl.toString());
  });
});

test('route styles and the installed app share one palette', () => {
  const theme = JSON.parse(read('theme.json'));
  for (const file of ['app/admin/studio-workspace.css', 'app/book/booking-refresh.css', 'app/precision-skin.css', 'app/globals.css']) {
    const css = read(file);
    assert.ok(!css.toLowerCase().includes(theme.pixel.primary), file + ' must use the shared primary');
    assert.doesNotMatch(css, /var\(--[\w-]+\)[a-f\d]{2}\b/i, file + ' invalid opacity suffix');
    if (file === 'app/precision-skin.css' || file === 'app/globals.css') continue;
    postcss.parse(css).walkDecls(decl => {
      assert.doesNotMatch(decl.prop, /^--(?:pixel|realtor)-/, file + ' overrides the theme');
    });
  }
  for (const route of ['auth', 'portal', 'book', 'admin']) {
    assert.doesNotMatch(read(`app/${route}/layout.tsx`), /themeColor:/);
  }
  assert.match(read('app/layout.tsx'), /themeColor: theme\.surfaces\.bg/);
  assert.match(read('app/manifest.ts'), /background_color: theme\.surfaces\.bg/);
  assert.match(read('app/manifest.ts'), /theme_color: theme\.pixel\.primary/);
});

test('account help covers filtered mail without disclosing whether the address exists', () => {
  const reset = read('app/auth/reset/page.tsx');
  assert.match(reset, /If that email matches an account/);
  assert.match(reset, /newest link in this browser/);
  assert.match(reset, /Spam or Junk for “Reset Your Password”/);
  assert.match(read('app/auth/check-email/page.tsx'), /Spam or Junk/);
});

test('the offline page and its cache revision match the app theme', () => {
  execFileSync(process.execPath, ['scripts/sync-offline-theme.mjs', '--check'], {
    cwd: new URL('..', import.meta.url),
  });
});
