import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/mcp.js';

test('authenticated reporting tools return source evidence and compare forecast quantities', async t => {
  process.env.MCP_PILOT_TOKEN = 'x'.repeat(40);
  for (const name of ['CW_COMPANY_ID', 'CW_CLIENT_ID', 'CW_PUBLIC_KEY', 'CW_PRIVATE_KEY']) process.env[name] = 'test';
  const requests = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    requests.push(url);
    let body;
    if (url.pathname.endsWith('/forecast')) body = [{ id: 25, catalogItem: { id: 2125 }, quantity: 5 }];
    else if (url.pathname.endsWith('/opportunities/2104')) body = { id: 2104, company: { id: 1 }, site: { id: 3 } };
    else if (url.pathname.endsWith('/time/entries')) body = [{ id: 1, actualHours: 1.25, billableOption: 'Billable' }];
    else body = Array.from({ length: 100 }, (_, i) => ({ id: i + 1 }));
    return Response.json(body);
  });
  async function call(name, args) {
    const req = { method: 'POST', headers: { authorization: 'Bearer ' + process.env.MCP_PILOT_TOKEN },
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } };
    let output;
    await handler(req, { setHeader() {}, json(value) { output = value; } });
    return output;
  }
  const value = reply => JSON.parse(reply.result.content[0].text);
  const tickets = value(await call('search_tickets', { from: '2026-12-01', to: '2026-12-02', companyId: 4 }));
  assert.equal(tickets.nextPage, 2);
  assert.match(requests[0].searchParams.get('conditions'), /company\/id=4/);
  assert.equal((await call('search_tickets', { from: '2026-12-01', to: '2026-12-02', conditions: 'x' })).error.code, -32602);
  assert.equal((await call('search_tickets', { from: '2026-02-30', to: '2026-03-01' })).result.isError, true);
  const time = value(await call('list_ticket_time_entries', { ticketId: 42 }));
  assert.equal(time.pageHoursByBillingOption.Billable, 1.25);
  const args = { opportunityId: 2104, expectedCompanyId: 2, expectedSiteId: 3, expectedCatalogItemId: 2125, expectedQuantity: 5 };
  const forecast = value(await call('get_opportunity_forecast', args));
  assert.equal(forecast.checks.company.status, 'mismatch');
  assert.equal(forecast.checks.site.status, 'match');
  assert.equal(forecast.checks.product.status, 'match');
  assert.deepEqual(forecast.checks.product.forecastIds, [25]);
  assert.equal(value(await call('get_opportunity_forecast', { ...args, page: 2 })).checks.product.status, 'inconclusive');
});

test('resolves the caller and Remnant, then checks exact resource assignment', async t => {
  const { reports } = await import('../lib/reporting.js');
  for (const key of ['CW_COMPANY_ID', 'CW_CLIENT_ID', 'CW_PUBLIC_KEY', 'CW_PRIVATE_KEY']) process.env[key] = 'test';
  const requests = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    requests.push(url);
    if (url.pathname.endsWith('/system/members')) return Response.json([
      { id: 5, identifier: 'Jay', officeEmail: 'jay@example.com' },
    ]);
    if (url.pathname.endsWith('/company/companies')) return Response.json([{ id: 9, name: 'Remnant Management, Inc.' }]);
    return Response.json(Array.from({ length: 100 }, (_, index) => ({
      id: index + 1, resources: index === 0 ? 'Other, Jay' : 'Jay2', company: { id: 9 }, closedFlag: false,
    })));
  });
  const lookup = reports.get('list_my_tickets').run;
  const result = await lookup({ callerEmail: 'JAY@example.com', company: 'Remnant', scope: 'open' });
  assert.equal(result.member.id, 5);
  assert.equal(result.company.id, 9);
  assert.deepEqual(result.records.map(ticket => ticket.id), [1]);
  assert.equal(result.nextPage, 2);
  assert.match(requests[1].searchParams.get('conditions'), /Remnant Management, Inc\./);
  assert.equal(requests[2].searchParams.get('conditions'), 'resources contains "Jay" AND company/id=9 AND closedFlag=false');
  assert.equal((await lookup({ callerEmail: 'kyle@example.com' })).status, 'member_not_found');
  assert.equal(requests.length, 4);
});
