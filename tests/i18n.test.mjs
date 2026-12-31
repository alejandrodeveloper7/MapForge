import test from 'node:test';
import assert from 'node:assert/strict';
import { TEXTS } from '../src/i18n.js';
import { DEFAULTS, PIPELINES } from '../src/engine.js';

test('every section, slider and pipeline has a name', () => {
  for (const id of Object.keys(PIPELINES)) assert.ok(TEXTS.en[`pipe.${id}`], id);
  for (const sec of ['height', 'normal', 'ao', 'rough', 'metal']) {
    assert.ok(TEXTS.en[`sec.${sec}`], sec);
    for (const key of Object.keys(DEFAULTS[sec])) if (!['picks', 'strokes'].includes(key)) assert.ok(TEXTS.en[`${sec}.${key}`], `${sec}.${key}`);
  }
});
