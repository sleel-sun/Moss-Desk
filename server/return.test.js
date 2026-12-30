import test from 'node:test';
import assert from 'node:assert/strict';
import { chatOrderReturnUrl, websiteReturnOrigin } from './return.js';

test('websiteReturnOrigin turns configured allowed domains into https origins', () => {
  assert.equal(websiteReturnOrigin('ifcipa.eu.org'), 'https://ifcipa.eu.org');
  assert.equal(websiteReturnOrigin('apstore.eu.org'), 'https://apstore.eu.org');
  assert.equal(websiteReturnOrigin('ifcipa.eu.org, www.ifcipa.eu.org'), 'https://ifcipa.eu.org');
  assert.equal(websiteReturnOrigin('  shop.example.com  '), 'https://shop.example.com');
});

test('websiteReturnOrigin keeps ports and uses http for local hosts', () => {
  assert.equal(websiteReturnOrigin('localhost:4310'), 'http://localhost:4310');
  assert.equal(websiteReturnOrigin('192.168.33.222:5173'), 'http://192.168.33.222:5173');
  assert.equal(websiteReturnOrigin('shop.example.com:8443'), 'https://shop.example.com:8443');
});

test('websiteReturnOrigin prefers exact hosts over wildcard bases and strips schemes/paths', () => {
  assert.equal(websiteReturnOrigin('*.example.com, shop.example.com'), 'https://shop.example.com');
  assert.equal(websiteReturnOrigin('*.example.com'), 'https://example.com');
  assert.equal(websiteReturnOrigin('https://ifcipa.eu.org/landing'), 'https://ifcipa.eu.org');
  // Public hosts always get https; only local/private hosts fall back to http.
  assert.equal(websiteReturnOrigin('http://ifcipa.eu.org'), 'https://ifcipa.eu.org');
});

test('websiteReturnOrigin yields nothing for empty or malformed domains', () => {
  assert.equal(websiteReturnOrigin(''), '');
  assert.equal(websiteReturnOrigin(null), '');
  assert.equal(websiteReturnOrigin(undefined), '');
  assert.equal(websiteReturnOrigin('   '), '');
  assert.equal(websiteReturnOrigin('not a domain!'), '');
  assert.equal(websiteReturnOrigin('*. '), '');
});

test('chatOrderReturnUrl uses the merchant website domain, never a demo-mall path', () => {
  assert.equal(chatOrderReturnUrl({ domainField: 'ifcipa.eu.org' }), 'https://ifcipa.eu.org');
  assert.equal(chatOrderReturnUrl({ domainField: '' }), '');
  assert.equal(chatOrderReturnUrl({}), '');
  assert.equal(chatOrderReturnUrl(), '');
  for (const input of [{ domainField: 'ifcipa.eu.org' }, { domainField: 'apstore.eu.org' }]) {
    assert.match(chatOrderReturnUrl(input), /^https:\/\//);
    assert.doesNotMatch(chatOrderReturnUrl(input), /\/site\//);
  }
});
