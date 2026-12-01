import test from 'node:test';
import assert from 'node:assert/strict';
import {requireTicketId,unwrapList} from '../lib/psa.js';
import handler from '../api/mcp.js';

test('normalizes both observed notes formats',()=>{
  assert.deepEqual(unwrapList([{id:1}]),[{id:1}]);
  assert.deepEqual(unwrapList({value:[{id:1}]}),[{id:1}]);
  assert.throws(()=>unwrapList({}));
  assert.throws(()=>requireTicketId('../1'));
});
function response(){return {statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(s){this.statusCode=s;return this;},json(v){this.body=v;return this;},end(){return this;}};}
test('endpoint rejects missing auth and only exposes read tools',async()=>{
  process.env.MCP_PILOT_TOKEN='x'.repeat(40);
  const denied=response();await handler({headers:{},method:'POST'},denied);assert.equal(denied.statusCode,401);
  const result=response();await handler({headers:{authorization:`Bearer ${process.env.MCP_PILOT_TOKEN}`},method:'POST',body:{jsonrpc:'2.0',id:1,method:'tools/list'}},result);
  assert.equal(result.body.result.tools.length,4);assert.ok(result.body.result.tools.every(tool => tool.annotations.readOnlyHint));
  const invalid=response();await handler({headers:{authorization:`Bearer ${process.env.MCP_PILOT_TOKEN}`},method:'POST',body:{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'get_ticket_context',arguments:{ticketId:'unsafe'}}}},invalid);
  assert.equal(invalid.body.error.code,-32602);
});
