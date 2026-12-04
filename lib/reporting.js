import { get, unwrapList } from './psa.js';

const id = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const date = { type: 'string', description: 'UTC date, YYYY-MM-DD' };
const pageSize = 100;

function report(description, properties, required, run) {
  return { description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, run };
}

function conditionDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Invalid UTC date');
  const parsed = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== value) throw new Error('Invalid UTC date');
  return '[' + parsed.toISOString() + ']';
}

function dateConditions(field, from, to) {
  const start = conditionDate(from);
  const end = conditionDate(to);
  if (start >= end) throw new Error('Start date must precede end date');
  return [field + '>=' + start, field + '<' + end];
}

async function list(path, conditions, page, fields) {
  const query = new URLSearchParams({ page, pageSize, orderBy: 'id asc' });
  if (conditions.length) query.set('conditions', conditions.join(' AND '));
  if (fields) query.set('fields', fields);
  try {
    return unwrapList(await get(path + '?' + query));
  } catch (error) {
    const status = /^PSA request failed \(HTTP (\d{3})\)$/.exec(error.message);
    const stages = { '/system/members': 'member lookup', '/company/companies': 'company lookup', '/service/tickets': 'ticket search' };
    if (status && stages[path]) throw new Error(`PSA ${stages[path]} failed (HTTP ${status[1]})`);
    throw error;
  }
}

function listing(path, filters, page, records) {
  return { source: path, filters, page, pageSize, records, complete: records.length < pageSize,
    nextPage: records.length < pageSize ? null : page + 1, retrievedAt: new Date().toISOString() };
}


const memberPath = '/system/members';
const memberFields = 'id,identifier,firstName,lastName,officeEmail';
const companyPath = '/company/companies';
const companyFields = 'id,identifier,name';
const normalize = value => String(value ?? '').trim().toLowerCase();

function conditionText(value) {
  const trimmed = value.trim();
  return trimmed && trimmed.length <= 200 && !/["\\%\u0000-\u001f]/.test(trimmed)
    ? '"' + trimmed + '"'
    : null;
}

async function assignedTickets({ callerEmail, company, scope = 'all', page = 1 }) {
  const email = normalize(callerEmail);
  const emailCondition = conditionText(email);
  if (!emailCondition || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    return { status: 'caller_email_required' };
  }
  const members = await list(memberPath, ['inactiveFlag=false', 'officeEmail=' + emailCondition], 1, memberFields);
  const matches = members.filter(member => normalize(member.officeEmail) === email);
  if (members.length === pageSize || matches.length !== 1) {
    return { status: matches.length > 1 || members.length === pageSize ? 'member_ambiguous' : 'member_not_found' };
  }
  const member = matches[0];
  const identifier = normalize(member.identifier);
  const identifierCondition = conditionText(member.identifier ?? '');
  if (!identifierCondition || !Number.isSafeInteger(member.id) || member.id < 1) {
    return { status: 'member_identifier_unavailable' };
  }

  let customer;
  if (company !== undefined) {
    const label = normalize(company) === 'remnant' ? 'Remnant Management, Inc.' : company;
    const literal = conditionText(label);
    if (!literal) return { status: 'invalid_company_query' };
    const exact = await list(companyPath, ['(name=' + literal + ' OR identifier=' + literal + ')'], 1, companyFields);
    const candidates = exact.length ? exact
      : await list(companyPath, ['(name contains ' + literal + ' OR identifier contains ' + literal + ')'], 1, companyFields);
    if (candidates.length !== 1) {
      return { status: candidates.length ? 'company_ambiguous' : 'company_not_found',
        candidates: candidates.slice(0, 10) };
    }
    customer = candidates[0];
    if (!Number.isSafeInteger(customer.id) || customer.id < 1) return { status: 'company_identifier_unavailable' };
  }

  const conditions = ['resources contains ' + identifierCondition];
  if (customer) conditions.push('company/id=' + customer.id);
  if (scope !== 'all') conditions.push('closedFlag=' + (scope === 'closed'));
  const path = '/service/tickets';
  const candidates = await list(path, conditions, page, 'id,summary,company,board,status,resources,closedFlag,dateEntered,closedDate');
  const records = candidates.filter(ticket =>
    typeof ticket.resources === 'string' && ticket.resources.split(',').some(resource => normalize(resource) === identifier) &&
    (!customer || ticket.company?.id === customer.id) &&
    (scope === 'all' || ticket.closedFlag === (scope === 'closed')));
  // A page can have only substring matches. Continue based on the upstream page.
  return { status: 'ok', member: { id: member.id, identifier: member.identifier }, company: customer ?? null,
    ...listing(path, { scope }, page, candidates), records };
}

export const reports = new Map(Object.entries({
  list_members: report('List active ConnectWise PSA members in FDS, including their numeric ID, identifier and work email. Follow nextPage for the full active directory.',
    { page: id }, [], async ({ page = 1 }) =>
      listing(memberPath, { active: true }, page, await list(memberPath, ['inactiveFlag=false'], page, memberFields))),
  list_my_tickets: report('Use for my tickets, including my tickets for a customer. Copilot must bind callerEmail to the signed-in user email or UPN, never infer it from the conversation. Use the exact customer name or identifier when known; Remnant maps to Remnant Management, Inc. Follow nextPage even when records is empty. If the tool reports an unresolved identity or company, explain the issue and avoid an unfiltered search.',
    { callerEmail: { type: 'string', description: 'Signed-in Copilot user work email or UPN' },
      company: { type: 'string', description: 'Optional customer name or identifier' },
      scope: { type: 'string', enum: ['all', 'open', 'closed'], description: 'Defaults to all statuses' }, page: id },
    ['callerEmail'], assignedTickets),
  search_tickets: report('List tickets entered in a UTC date range. End date is exclusive. Follow nextPage for a complete result.',
    { from: date, to: date, companyId: id, boardId: id, statusId: id, page: id }, ['from', 'to'],
    async ({ page = 1, ...filters }) => {
      const conditions = dateConditions('dateEntered', filters.from, filters.to);
      for (const [key, field] of [['companyId', 'company/id'], ['boardId', 'board/id'], ['statusId', 'status/id']]) {
        if (filters[key] !== undefined) conditions.push(field + '=' + filters[key]);
      }
      const path = '/service/tickets';
      const records = await list(path, conditions, page, 'id,summary,company,board,status,dateEntered,closedDate');
      return listing(path, filters, page, records);
    }),
  list_ticket_time_entries: report('Read structured time entries for a known ticket. Hour totals apply only to the returned page.',
    { ticketId: id, page: id }, ['ticketId'], async ({ ticketId, page = 1 }) => {
      const path = '/time/entries';
      const records = await list(path, ['(chargeToType="ServiceTicket" OR chargeToType="ProjectTicket")', 'chargeToId=' + ticketId],
        page, 'id,chargeToId,chargeToType,member,timeStart,timeEnd,actualHours,billableOption');
      const groups = new Map();
      let missingActualHours = 0;
      for (const entry of records) {
        if (!Number.isFinite(entry.actualHours)) {
          missingActualHours++;
          continue;
        }
        const category = entry.billableOption ?? 'Unspecified';
        groups.set(category, (groups.get(category) ?? 0) + entry.actualHours);
      }
      const pageHoursByBillingOption = Object.fromEntries([...groups].map(([key, hours]) => [key, Number(hours.toFixed(6))]));
      return { ...listing(path, { ticketId }, page, records), pageHoursByBillingOption, missingActualHours };
    }),
  get_opportunity_forecast: report('Read the Opportunity and forecast lines for a known ID. Optionally compare expected company, contact, site and catalog item quantity. Supply expected values from the storefront order.',
    { opportunityId: id, page: id, expectedCompanyId: id, expectedContactId: id, expectedSiteId: id,
      expectedCatalogItemId: id, expectedQuantity: id }, ['opportunityId'],
    async ({ opportunityId, page = 1, expectedCompanyId, expectedContactId, expectedSiteId, expectedCatalogItemId, expectedQuantity }) => {
      if ((expectedCatalogItemId === undefined) !== (expectedQuantity === undefined)) {
        throw new Error('Expected catalog item and quantity must be supplied together');
      }
      const opportunityPath = '/sales/opportunities/' + opportunityId;
      const path = opportunityPath + '/forecast';
      const opportunity = await get(opportunityPath + '?fields=id,name,company,contact,site,status,stage');
      const records = await list(path, [], page);
      const result = { opportunity, ...listing(path, { opportunityId }, page, records), checks: {} };
      for (const [field, expected] of [['company', expectedCompanyId], ['contact', expectedContactId], ['site', expectedSiteId]]) {
        if (expected !== undefined) {
          const actual = opportunity[field]?.id ?? null;
          result.checks[field] = { expected, actual, status: actual === null ? 'unavailable' : actual === expected ? 'match' : 'mismatch' };
        }
      }
      if (expectedCatalogItemId !== undefined) {
        const matched = records.filter(line => line.catalogItem?.id === expectedCatalogItemId);
        const observedQuantity = matched.reduce((total, line) => total + (Number.isFinite(line.quantity) ? line.quantity : 0), 0);
        const incomplete = page !== 1 || !result.complete || matched.some(line => !Number.isFinite(line.quantity));
        result.checks.product = { expectedCatalogItemId, expectedQuantity, observedQuantity, forecastIds: matched.map(line => line.id),
          status: incomplete ? 'inconclusive' : observedQuantity === expectedQuantity ? 'match' : 'mismatch' };
      }
      return result;
    }),
}));

export function validReportArguments(schema, args) {
  return args && typeof args === 'object' && !Array.isArray(args) &&
    schema.required.every(key => Object.hasOwn(args, key)) &&
    Object.entries(args).every(([key, value]) => {
      if (!Object.hasOwn(schema.properties, key)) return false;
      return schema.properties[key].type === 'integer'
        ? Number.isSafeInteger(value) && value > 0
        : typeof value === 'string' && (!schema.properties[key].enum || schema.properties[key].enum.includes(value));
    });
}
