import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('SilentTerms-demo.html', import.meta.url), 'utf8');
const [, script] = html.match(/<script>([\s\S]+)<\/script>/);

function demo() {
  const events = new Map();
  const role = { value: 'supplier' };
  const expire = {};
  const reset = {};
  const result = {};
  const form = {
    checked: [],
    reset() { this.checked = []; },
    querySelectorAll() { return this.checked.map(value => ({ value })); },
  };
  const elements = { '#role': role, '#preferences': form, '#expire': expire, '#reset': reset, '#result': result };

  for (const [id, element] of Object.entries(elements)) {
    assert(html.includes('id="' + id.slice(1) + '"'));
    element.addEventListener = (event, callback) => events.set(id + event, callback);
  }
  runInNewContext(script, { document: { querySelector: selector => elements[selector] } });

  return {
    show(value) {
      role.value = value;
      events.get('#rolechange')();
    },
    submit(values) {
      form.checked = values;
      events.get('#preferencessubmit')({ preventDefault() {} });
    },
    waitUntilExpired() { events.get('#expireclick')(); },
    resetDemo() { events.get('#resetclick')(); },
    message() { return result.textContent; },
    formHidden() { return form.hidden; },
  };
}

const matched = demo();
matched.submit([1, 2, 4, 8]);
assert.match(matched.message(), /at most three/i);
matched.submit([2, 4]);
assert.match(matched.message(), /Waiting/);
matched.submit([1]);
matched.show('buyer');
matched.submit([1, 2, 4]);
assert.match(matched.message(), /24 Dec.*3%/);
matched.waitUntilExpired();
assert.match(matched.message(), /Agreement/);
matched.show('auditor');
assert(matched.formHidden());
assert.match(matched.message(), /Auditor decrypted outcome.*24 Dec.*3%/);
matched.show('observer');
assert(matched.formHidden());
assert.doesNotMatch(matched.message(), /24 Dec|3%/);
const observerFinalized = matched.message();
matched.resetDemo();
assert(!matched.formHidden());
assert.match(matched.message(), /Submit your selection/);

const noDeal = demo();
noDeal.submit([2]);
noDeal.show('buyer');
noDeal.submit([4]);
assert.match(noDeal.message(), /No common date/);
noDeal.show('observer');
assert.equal(noDeal.message(), observerFinalized);

const expired = demo();
expired.submit([2]);
expired.waitUntilExpired();
expired.show('buyer');
assert(expired.formHidden());
expired.submit([2]);
assert.match(expired.message(), /Deadline passed/);
assert.notEqual(expired.message(), noDeal.message());

console.log('Demo checks passed: input limit, waiting, one submission, earliest match, final result stability, auditor read-only, observer output, reset, no deal, and expiry.');
