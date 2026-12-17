import test from 'node:test';
import assert from 'node:assert/strict';

// A fake project + stubbed fetch, set before the import so the real
// credentials in a local .env are never used.
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
process.env.SUPABASE_URL = 'https://testproject.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = `${part({ alg: 'none' })}.${part({
  role: 'service_role',
  ref: 'testproject',
})}.test`;

const tables = { send_claims: [], message_log: [] };
const requests = [];
globalThis.fetch = async (input) => {
  const url = new URL(typeof input === 'string' ? input : input.url || input);
  assert.equal(url.hostname, 'testproject.supabase.co');
  const table = url.pathname.split('/').pop();
  requests.push({ table, params: url.searchParams });
  const id =
    url.searchParams.get('message_id') ||
    url.searchParams.get('variables->>__providerMessageId');
  const rows = tables[table]
    .filter((row) => `eq.${row.messageId}` === id)
    .map((row) => ({ shopify_order_id: row.orderId }));
  return new Response(JSON.stringify(rows), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

const { findOrderByReplyMessageId } = await import('../src/supabase.js');

function setup({ claims = [], logs = [] }) {
  tables.send_claims = claims;
  tables.message_log = logs;
  requests.length = 0;
}

test('an automatic send resolves from its claim without reading the log', async () => {
  setup({ claims: [{ messageId: 'wamid.auto', orderId: '1001' }] });
  assert.equal(await findOrderByReplyMessageId('wamid.auto'), '1001');
  assert.deepEqual(requests.map((r) => r.table), ['send_claims']);
});

test('a manual send without a claim resolves from its successful log row', async () => {
  setup({ logs: [{ messageId: 'wamid.manual', orderId: '1002' }] });
  assert.equal(await findOrderByReplyMessageId('wamid.manual'), '1002');
  const logRequest = requests.find((r) => r.table === 'message_log');
  assert.equal(logRequest.params.get('success'), 'eq.true');
});

test('an unknown message id stays unresolved', async () => {
  setup({});
  assert.equal(await findOrderByReplyMessageId('wamid.unknown'), null);
});

test('a message id logged for different orders is never guessed', async () => {
  setup({
    logs: [
      { messageId: 'wamid.dup', orderId: '1003' },
      { messageId: 'wamid.dup', orderId: '1004' },
    ],
  });
  assert.equal(await findOrderByReplyMessageId('wamid.dup'), null);
});

test('a synthetic test order is never resolved', async () => {
  setup({ logs: [{ messageId: 'wamid.test', orderId: 'TEST-1700000000000' }] });
  assert.equal(await findOrderByReplyMessageId('wamid.test'), null);
});
