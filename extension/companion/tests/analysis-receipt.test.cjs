'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash, webcrypto} = require('node:crypto');
if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;
const {makeAnalysisReceipt, fingerprintPage} = require('../page-tools.js');
const page = (text, url) => ({title:'Private title', page_label:url, blocks:[{id:'B1',text}]});
const first = page('An exact private source passage about copper.', 'https://private.invalid/account');
const second = page('A separate private source passage.', 'https://private.invalid/other');
const ref = (p, label) => ({page:label,block_id:'B1',page_block_number:1,text:p.blocks[0].text});
const input = {mode:'offline-search',question:'Private question',answer:'Private answer',first,refs:[ref(first,'A')]};
test('receipt binds exact snapshot, question and answer with reproducible body checksum', async () => {
  const r = await makeAnalysisReceipt(input);
  assert.equal(r.captures[0].snapshot_sha256, await fingerprintPage(first));
  assert.deepEqual(r.references,[{page:'A',block_number:1}]);
  assert.equal(r.checks.exact_capture_matches,1);
  assert.equal(r.checks.semantic_support,'not_assessed');
  const {receipt_sha256,...body}=r;
  assert.equal(receipt_sha256,createHash('sha256').update(JSON.stringify(body)).digest('hex'));
  assert.deepEqual(await makeAnalysisReceipt(input),r);
  assert.notEqual((await makeAnalysisReceipt({...input,answer:'Changed answer'})).receipt_sha256,r.receipt_sha256);
});
test('receipt excludes raw private content and arbitrary backend properties', async () => {
  const r=await makeAnalysisReceipt({...input,refs:[{...ref(first,'A'),secret:'PAIRING_SECRET'}]});
  const raw=JSON.stringify(r);
  for(const value of [first.title,first.page_label,first.blocks[0].text,input.question,input.answer,'PAIRING_SECRET'])
    assert.ok(!raw.includes(value));
});
test('wrong page, altered quotes and extra source entries cannot be attested', async () => {
  const r=await makeAnalysisReceipt({...input,refs:[ref(second,'B'),{...ref(first,'A'),text:'altered'},ref(first,'A')]});
  assert.equal(r.checks.exact_capture_matches,1);
  assert.equal(r.checks.rejected_references,2);
  const over=await makeAnalysisReceipt({...input,refs:Array.from({length:21},()=>ref(first,'A'))});
  assert.equal(over.references.length,20);
  assert.equal(over.checks.rejected_references,1);
});
test('comparison receipts bind two independently labelled snapshots',async()=>{
  const r=await makeAnalysisReceipt({...input,mode:'paired-compare',second,refs:[ref(first,'A'),ref(second,'B')]});
  assert.deepEqual(r.references,[{page:'A',block_number:1},{page:'B',block_number:1}]);
  assert.equal(r.captures[1].snapshot_sha256,await fingerprintPage(second));
  await assert.rejects(makeAnalysisReceipt({...input,mode:'paired-compare'}));
  await assert.rejects(makeAnalysisReceipt({...input,second}));
});
test('incomplete answers and arbitrary modes cannot be receipted',async()=>{
  await assert.rejects(makeAnalysisReceipt({...input,answer:'   '}));
  await assert.rejects(makeAnalysisReceipt({...input,mode:'external'}));
  await assert.rejects(makeAnalysisReceipt({...input,first:null}));
});
