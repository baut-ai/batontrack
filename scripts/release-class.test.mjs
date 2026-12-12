// The release class on made-up contracts and migrations.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { contractDiff, nextVersion, releaseClass } from './release-class.mjs';

const base = {
  tools: { thing_get: { type: 'object', properties: { key: { type: 'string', description: 'old words' }, mode: { enum: ['a', 'b'] } }, required: ['key'] } },
  views: ['board', 'search'],
  shapes: { get: { key: true, status: true } },
  policy: { api: '1.0', parts: { policy: ['actors', 'rules'] } },
};
const copy = () => structuredClone(base);
const cls = (next, extra = {}) => releaseClass({ packedChanged: true, oldContract: base, newContract: next, ...extra }).class;
const ADD = { name: '0003-more.sql', text: 'CREATE TABLE more (id INTEGER PRIMARY KEY);' };
const DROP = { name: '0003-less.sql', text: 'DROP TABLE things;' };

test('nothing packed changes: no release', () => {
  assert.equal(releaseClass({ packedChanged: false, oldContract: base, newContract: base }).class, null);
});

test('patch: the packed files change, the contract does not; a description is words', () => {
  assert.equal(cls(copy()), 'patch');
  const c = copy();
  c.tools.thing_get.properties.key.description = 'new words';
  assert.equal(cls(c), 'patch');
});

test('minor: a gain, an additive migration, a later policy minor, a leaf that grows fields', () => {
  const tool = copy(); tool.tools.thing_put = { type: 'object' };
  const view = copy(); view.views.push('roadmap');
  const field = copy(); field.shapes.get.next = true;
  const optional = copy(); optional.tools.thing_get.required = [];
  const api = copy(); api.policy.api = '1.1';
  const grows = copy(); grows.shapes.get.status = { name: true };
  for (const c of [tool, view, field, optional, api, grows]) assert.equal(cls(c), 'minor');
  assert.equal(cls(copy(), { added: [ADD] }), 'minor');
});

test('major: a removal, a field required, an enum value dropped, a changed type, a policy major, a non-additive migration, the label', () => {
  const gone = copy(); delete gone.tools.thing_get;
  const view = copy(); view.views = ['board'];
  const field = copy(); delete field.shapes.get.status;
  const required = copy(); required.tools.thing_get.required.push('mode');
  const en = copy(); en.tools.thing_get.properties.mode.enum = ['a'];
  const type = copy(); type.tools.thing_get.properties.key.type = 'number';
  const api = copy(); api.policy.api = '2.0';
  const part = copy(); part.policy.parts.policy = ['actors'];
  for (const c of [gone, view, field, required, en, type, api, part]) assert.equal(cls(c), 'major');
  assert.equal(cls(copy(), { added: [DROP] }), 'major');
  assert.equal(cls(copy(), { majorLabel: true }), 'major');
  assert.match(releaseClass({ packedChanged: true, oldContract: base, newContract: gone }).reasons.join(), /loses or narrows: tools\.thing_get/);
});

test('the diff names paths; the next version from the tag', () => {
  const c = copy(); c.views.push('x'); delete c.shapes.get.key;
  assert.deepEqual(contractDiff(base, c), { lost: ['shapes.get.key'], gained: ['views["x"]'] });
  assert.equal(nextVersion('core-v1.4.2', 'patch'), '1.4.3');
  assert.equal(nextVersion('core-v1.4.2', 'minor'), '1.5.0');
  assert.equal(nextVersion('core-v1.4.2', 'major'), '2.0.0');
});
