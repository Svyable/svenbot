'use strict';
// All runtime assets are packaged with the extension. No remote JS, analytics
// or browser actions beyond the single user-initiated activeTab read.
const HOST = 'http://127.0.0.1:8767';
let page = null;
let secondPage = null;
let sessionToken = '';
let paired = false;
let controller = null;
let browserModelReady = false;
let browserModelStatus = "unchecked";
let receiptContext = null;
let pairingBusy = false;
let captureEpoch = 0;
let capturePending = false;

const byId = name => document.getElementById(name);
function status(text, id = 'analysis-status') { byId(id).textContent = text; }
function refresh() {
  byId('connect').disabled = pairingBusy || !!controller;
  byId('disconnect').disabled = pairingBusy;
  byId('capture').disabled = capturePending;
  byId('ask').disabled = !page || capturePending || !paired || !!controller;
  byId('find').disabled = !page || capturePending || !!controller;
  byId('capture-compare').disabled = !page || capturePending || !!controller;
  byId('compare-offline').disabled = !page || capturePending || !secondPage || !!controller;
  byId('compare-online').disabled = !page || capturePending || !secondPage || !paired || !!controller;
  byId('browser-ai-check').disabled = !!controller;
  byId('browser-ai-enable').disabled = !!controller || browserModelStatus === 'unsupported' || browserModelStatus === 'unavailable' || browserModelStatus === 'unchecked';
  byId('browser-ai-ask').disabled = !browserModelReady || !page || capturePending || !!controller;
  byId('browser-ai-compare').disabled = !browserModelReady || !page || capturePending || !secondPage || !!controller;
}
function clearAnalysis() {
  receiptContext = null;
  byId('show-analysis-receipt').disabled = true;
  byId('analysis-receipt').hidden = true;
  byId('analysis-receipt').textContent = '';
  byId('answer-card').hidden = true;
  byId('answer').textContent = '';
  byId('sources').hidden = true;
  byId('source-items').replaceChildren();
  byId('source-warning').textContent = '';
  status('');
}
function setPage(next) {
  page = next;
  setSecondPage(null);
  clearAnalysis();
  byId('page-preview').hidden = !next;
  if (next) {
    const lines = next.blocks.map(b => `${b.id} · ${b.text}`);
    byId('page-preview').textContent = `${next.page_label}\n${next.title}\n\n${lines.join('\n\n')}`;
    const limits = next.capture?.sampled ?
      ` · coverage sampled from ${next.capture.eligible} eligible blocks` : '';
    const clipped = next.capture?.clipped ? ` · ${next.capture.clipped} shortened blocks` : '';
    const receipt = next.fingerprint ? ` · snapshot ${next.fingerprint.slice(0, 12)}` : '';
    status(`${next.blocks.length} visible text blocks · ${next.total_characters} characters${limits}${clipped}${receipt}. Review the preview before sending.`, 'page-status');
    byId('capture-receipt').hidden = !next.fingerprint;
    byId('capture-hash').textContent = next.fingerprint || '';
  } else {
    byId('page-preview').textContent = '';
    byId('capture-receipt').hidden = true;
    byId('capture-hash').textContent = '';
    status('No page selected.', 'page-status');
  }
  refresh();
}

function setSecondPage(next) {
  secondPage = next;
  clearAnalysis();
  byId('compare-preview').hidden = !next;
  if (next) {
    byId('compare-preview').textContent = `${next.page_label}\n${next.title}\n\n` +
      next.blocks.map(b => `${b.id} · ${b.text}`).join('\n\n');
    const coverage = next.capture?.sampled ?
      ` · sampled from ${next.capture.eligible} eligible blocks` : '';
    const receipt = next.fingerprint ? ` · snapshot ${next.fingerprint.slice(0, 12)}` : '';
    status(`Second page: ${next.blocks.length} visible text blocks${coverage}${receipt}. Review before sending.`, 'compare-status');
  } else {
    byId('compare-preview').textContent = '';
    status('No second page selected.', 'compare-status');
  }
  refresh();
}

async function readCurrentTab() {
  const active = await chrome.tabs.query({active: true, currentWindow: true});
  const tab = active[0];
  if (!tab?.id || !/^https?:\/\//i.test(tab.url || '')) {
    throw new Error('Select a normal http(s) page and click the Svenbot toolbar icon again.');
  }
  const result = await chrome.scripting.executeScript({
    target: {tabId: tab.id}, func: extractVisiblePage
  });
  const current = result?.[0]?.result;
  if (!current?.blocks?.length) throw new Error('No eligible visible text on this page. Protected pages and forms are not readable.');
  // A tab may have changed during the read; never silently use stale content.
  const latest = await chrome.tabs.get(tab.id);
  if (latest.url !== tab.url) throw new Error('Tab navigated during capture; click Read again.');
  // A digest of the normalized in-memory snapshot, not independent web proof.
  try { current.fingerprint = await fingerprintPage(current); }
  catch (_) { current.fingerprint = null; } // Browser's crypto API unavailable.
  return current;
}

async function connect() {
  if (pairingBusy || controller) return;
  const proposed = byId('token').value.trim();
  if (!proposed) { status('Paste the token printed by svenbot bridge.'); return; }
  pairingBusy = true;
  paired = false; sessionToken = '';
  byId('pair-label').textContent = 'Pairing…';
  clearAnalysis();
  refresh();
  let timer;
  try {
    // Invoke permission API directly in the gesture before any await.
    const allowed = await chrome.permissions.request({origins: ['http://127.0.0.1/*']});
    await chrome.storage.session.remove('pairingToken');
    if (!allowed) throw Error('Localhost access was not granted.');
    const pairingAbort = new AbortController();
    timer = setTimeout(() => pairingAbort.abort(), 10000);
    const response = await fetch(`${HOST}/v1/extension/status`, {
      method:'POST', signal:pairingAbort.signal, credentials:'omit',
      headers:{'X-Svenbot-Token':proposed}, cache:'no-store', redirect:'error'
    });
    if (!response.ok) throw Error('Bridge refused pairing. Check extension ID and current token.');
    const data = await response.json();
    if (data.connected !== true) throw Error('Local bridge returned an unexpected response.');
    await chrome.storage.session.set({pairingToken:proposed});
    sessionToken = proposed; paired = true;
    byId('token').value = '';
    const inference = data.inference?.status || 'unverified';
    const readable = ({model_listed:'model listed', models_present_unverified:'models detected',
      model_not_listed:'model not listed', no_models:'no models',
      endpoint_reachable:'endpoint reachable', endpoint_unavailable:'model server offline'})[inference] || 'not checked';
    byId('pair-label').textContent = `Paired · ${readable}`;
    byId('pairing').open = false;
    status(`Paired with Svenbot. ${readable}. Read-only endpoint check, not proof of successful inference; no page text was sent.`);
  } catch(e) {
    paired = false; sessionToken = '';
    byId('pair-label').textContent = 'Not connected';
    byId('token').value = '';
    try { await chrome.storage.session.remove('pairingToken'); }
    catch (_) {
      status('Pairing failed; could not clear stored token. Restart Chrome before reconnecting.');
      return;
    }
    try { await chrome.permissions.remove({origins:['http://127.0.0.1/*']}); }
    catch (_) { /* Token forgotten; permission may require manual removal. */ }
    status(e?.name === 'AbortError' ? 'Pairing timed out.' : e.message);
  } finally {
    clearTimeout(timer);
    pairingBusy = false;
    refresh();
  }
}

function presentSources(refs, comparison = false) {
  const root = byId('source-items');
  root.replaceChildren();
  const {valid, rejected} = filterCaptureReferences(refs, page, comparison ? secondPage : null);
  for (const source of valid) {
    const card = document.createElement('div'); card.className = 'source-item';
    const label = document.createElement('div'); label.className = 'source-label';
    label.textContent = `[source ${root.childElementCount + 1}] · ${source.page ? `Page ${source.page} · ` : ''}${source.block_id} · block ${source.page_block_number} · exact capture match`;
    const excerpt = document.createElement('p'); excerpt.textContent = source.text;
    card.append(label, excerpt); root.append(card);
  }
  byId('source-warning').textContent = rejected.length ?
    `${rejected.length} source reference(s) did not match the active capture and were not displayed.` : '';
  byId('sources').hidden = !valid.length && !rejected.length;
}

// Only record a completed, displayed analysis. Never generate a receipt
// while streaming, after a failed request, or after the capture is cleared.
function recordReceipt(mode, question, refs) {
  receiptContext = {mode, question, answer:byId('answer').textContent,
    first:page, second:mode.endsWith('-compare') ? secondPage : null,
    refs:Array.isArray(refs) ? refs.slice(0, 21) : refs};
  byId('show-analysis-receipt').disabled = false;
}

async function showAnalysisReceipt() {
  const current = receiptContext;
  if (!current) return;
  try {
    const result = await makeAnalysisReceipt(current);
    if (receiptContext !== current) return;
    byId('analysis-receipt').textContent = JSON.stringify(result, null, 2);
    byId('analysis-receipt').hidden = false;
  } catch (e) {
    if (receiptContext === current) status('Evidence receipt unavailable: ' + e.message);
  }
}

function findSourcesOffline() {
  if (!page || capturePending || controller) return;
  const question = byId('question').value.trim();
  clearAnalysis();
  if (!question) { status('Enter search terms in the Question box first.'); return; }
  const hits = matchPageEvidence(page, question);
  byId('answer').textContent = hits.length
    ? `Found ${hits.length} matching captured passage(s). No AI or network was used. These are lexical matches, not verified answers.`
    : 'No matching captured passages. This is a text match, not a judgment that the page lacks an answer.';
  byId('backend').textContent = 'offline · exact text';
  byId('answer-card').hidden = false;
  const refs = hits.map(h => ({block_id:h.id, text:h.text, page_block_number:h.position+1}));
  presentSources(refs);
  recordReceipt('offline-search', question, refs);
  status('Offline source lookup complete. Page text has not left this extension.');
}

function compareSourcesOffline() {
  if (!page || capturePending || !secondPage || controller) return;
  clearAnalysis();
  const pairs = comparePageEvidence(page, secondPage);
  const refs = [];
  for (const pair of pairs) {
    refs.push({page:'A', block_id:pair.left.id, text:pair.left.text,
      page_block_number:pair.left.position + 1});
    refs.push({page:'B', block_id:pair.right.id, text:pair.right.text,
      page_block_number:pair.right.position + 1});
  }
  byId('answer').textContent = pairs.length ?
    `Found ${pairs.length} pair(s) sharing vocabulary across two explicitly captured pages. ` +
    `Terms include: ${[...new Set(pairs.flatMap(p => p.common))].slice(0, 20).join(', ')}. ` +
    'These matches do not establish agreement, contradiction or truth. No AI or network used.' :
    'No substantial shared vocabulary found among the captured passages. This does not prove the pages are unrelated.';
  byId('backend').textContent = 'offline · lexical crosscheck';
  byId('answer-card').hidden = false;
  presentSources(refs, true);
  recordReceipt('offline-compare', '', refs);
  status('Offline crosscheck complete. Neither page was transmitted.');
}

async function disconnect() {
  if (pairingBusy) return;
  pairingBusy = true;
  if (controller) controller.abort();
  paired = false; sessionToken = '';
  byId('token').value = '';
  byId('pair-label').textContent = 'Not connected';
  byId('pairing').open = true;
  clearAnalysis();
  refresh();
  try {
    await chrome.storage.session.remove('pairingToken');
    let retained = false;
    try {
      await chrome.permissions.remove({origins:['http://127.0.0.1/*']});
      if (chrome.permissions.contains)
        retained = await chrome.permissions.contains({origins:['http://127.0.0.1/*']});
    } catch (_) { retained = true; }
    status(retained
      ? 'Disconnected. Token forgotten; remove remaining localhost permission in Chrome settings.'
      : 'Disconnected. Session pairing token forgotten; reconnect to use a local model.');
  } finally {
    pairingBusy = false;
    refresh();
  }
}

async function runModelRequest(route, payload) {
  if (!paired || controller) return;
  clearAnalysis();
  const current = new AbortController();
  const firstSnapshot = page, secondSnapshot = secondPage;
  controller = current;
  refresh();
  status(route === 'compare' ? 'Comparing two excerpts sets on your local model…' :
    'Analyzing selected excerpts on your local model…');
  const timeout = setTimeout(() => current.abort(), 180_000);
  try {
    const response = await fetch(`${HOST}/v1/extension/${route}`, {
      method:'POST', cache:'no-store', redirect:'error', signal:current.signal,
      headers:{'Content-Type':'application/json', 'X-Svenbot-Token':sessionToken},
      credentials:'omit', body:JSON.stringify(payload)
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || `Local bridge returned HTTP ${response.status}`);
    }
    const data = await response.json();
    if (current.signal.aborted || firstSnapshot !== page || secondSnapshot !== secondPage)
      throw new DOMException('Capture changed', 'AbortError');
    if (typeof data.answer !== 'string' || !data.answer.trim())
      throw Error('Local model returned no complete answer.');
    byId('answer').textContent = data.answer;
    byId('backend').textContent = data.backend || 'local';
    byId('answer-card').hidden = false;
    const refs = data.references ?? [];
    presentSources(refs, route === 'compare');
    recordReceipt(route === 'compare' ? 'paired-compare' : 'paired-analyze', payload.question, refs);
    status('Complete · Source excerpts are exact captured text, not verification of model claims.');
  } catch (e) {
    status(e?.name === 'AbortError' ? 'Cancelled or timed out. No result saved.' :
      `Unable to analyze: ${e.message}`);
  } finally {
    clearTimeout(timeout);
    if (controller === current) controller = null;
    refresh();
  }
}

async function analyze(event) {
  event.preventDefault();
  const question = byId('question').value.trim();
  if (!page || capturePending || !question || !paired || controller) return;
  return runModelRequest('analyze', {question, page:{title:page.title, blocks:page.blocks}});
}

async function compareWithModel() {
  if (!page || capturePending || !secondPage || !paired || controller) return;
  const question = byId('question').value.trim() ||
    'Compare the supported findings, disagreements, and missing evidence.';
  return runModelRequest('compare', {question, pages:[
    {title:page.title,blocks:page.blocks},
    {title:secondPage.title,blocks:secondPage.blocks}
  ]});
}

async function checkBrowserAI() {
  const found = await BrowserAI.availability();
  browserModelStatus = found;
  browserModelReady = found === 'available';
  const descriptions = {
    available: 'Chrome on-device AI is available. It can answer without a local Svenbot server.',
    downloadable: 'Chrome reports an on-device model can be downloaded. Enable only if you agree to a browser-managed download.',
    downloading: 'Chrome is downloading its on-device model. Enable to monitor initialization.',
    unavailable: 'Chrome on-device AI is unavailable on this browser/device. Offline passages and paired Svenbot still work.',
    unsupported: 'Chrome Prompt API is not supported here. Offline passages and paired Svenbot still work.'
  };
  status(descriptions[found] || descriptions.unavailable, 'browser-ai-status');
  refresh();
}

// Explicit click is the consent boundary. Call BrowserAI.enable directly
// without awaiting an availability probe first: preserves user activation.
async function enableBrowserAI() {
  if (controller) return;
  const current = new AbortController();
  controller = current;
  refresh();
  status('Initializing Chrome device model. This may download model weights through Chrome…', 'browser-ai-status');
  try {
    await BrowserAI.enable({signal:current.signal, onProgress:percent => {
      if (!current.signal.aborted) status(`Chrome model download: ${percent}%`, 'browser-ai-status');
    }});
    if (current.signal.aborted) throw Object.assign(Error('Cancelled'), {name:'AbortError'});
    browserModelReady = true;
    browserModelStatus = 'available';
    status('Chrome on-device AI is ready. No source page text has been sent.', 'browser-ai-status');
  } catch (e) {
    browserModelReady = false;
    browserModelStatus = 'unavailable';
    status(e?.name === 'AbortError' ? 'Chrome model initialization cancelled.' :
      `Chrome AI could not start: ${e.message}`, 'browser-ai-status');
  } finally {
    if (controller === current) controller = null;
    refresh();
  }
}

async function runBrowserAI(compare) {
  if (!browserModelReady || !page || capturePending || (compare && !secondPage) || controller) return;
  const question = byId('question').value.trim() ||
    (compare ? 'Compare supported findings, conflicts, and gaps in these two pages.' :
      'Summarize the most important claims in this page and cite exact source blocks.');
  const first=page, second=secondPage;
  const current = new AbortController();
  controller=current;
  clearAnalysis();
  refresh();
  status('Generating on this device with Chrome AI. No Svenbot bridge or remote API…');
  try {
    const response = await BrowserAI.generate({pages:compare?[first,second]:[first],
      question, signal:current.signal, onText:answer => {
        if (current.signal.aborted || page!==first || secondPage!==second) return;
        byId('answer').textContent = answer;
        byId('answer-card').hidden = false;
        byId('backend').textContent = 'Chrome AI · generating';
      }});
    if (current.signal.aborted || page!==first || secondPage!==second)
      throw Object.assign(Error('Cancelled'),{name:'AbortError'});
    byId('answer').textContent = response.answer;
    byId('backend').textContent = response.backend;
    byId('answer-card').hidden = false;
    presentSources(response.references, compare);
    recordReceipt(compare ? 'chrome-compare' : 'chrome-analyze', question, response.references);
    status('Complete · Generated locally in Chrome. Cited excerpts are not fact verification.');
  } catch(e) {
    clearAnalysis(); // Never present interrupted or partial model output as complete.
    status(e?.name === 'AbortError' ? 'Chrome AI cancelled; incomplete response discarded.' :
      `Chrome AI unavailable: ${e.message}`);
  } finally {
    if(controller===current) controller=null;
    refresh();
  }
}

// Clear invalidates older in-flight DOM reads, even if Chrome finishes later.
async function captureSelected(comparison) {
  if (capturePending || (comparison && (!page || controller))) return;
  if (controller) controller.abort();
  const epoch = ++captureEpoch;
  capturePending = true;
  const statusId = comparison ? 'compare-status' : 'page-status';
  if (comparison) setSecondPage(null);
  else setPage(null);
  status('Reading the selected page…', statusId);
  try {
    const snapshot = await readCurrentTab();
    if (epoch !== captureEpoch) return;
    if (comparison) setSecondPage(snapshot);
    else setPage(snapshot);
  } catch(e) {
    if (epoch !== captureEpoch) return;
    status(e.message, statusId);
  } finally {
    if (epoch === captureEpoch) {
      capturePending = false;
      refresh();
    }
  }
}

async function bootstrap() {
  byId('extid').textContent = chrome.runtime.id;
  byId('capture').addEventListener('click', () => captureSelected(false));
  byId('connect').addEventListener('click', () => connect().catch(e => status(e.message)));
  byId('find').addEventListener('click', findSourcesOffline);
  byId('browser-ai-check').addEventListener('click', () => {checkBrowserAI().catch(e => status(`Chrome AI check failed: ${e.message}`, 'browser-ai-status'));});
  byId('browser-ai-enable').addEventListener('click', () => {enableBrowserAI().catch(e => status(`Chrome AI initialization failed: ${e.message}`, 'browser-ai-status'));});
  byId('browser-ai-ask').addEventListener('click', () => {runBrowserAI(false);});
  byId('browser-ai-compare').addEventListener('click', () => {runBrowserAI(true);});
  byId('capture-compare').addEventListener('click', () => captureSelected(true));
  byId('compare-offline').addEventListener('click', compareSourcesOffline);
  byId('compare-online').addEventListener('click', compareWithModel);
  byId('disconnect').addEventListener('click', () => {
    disconnect().catch(e => status(`Could not complete disconnect: ${e.message}`));
  });
  byId('copy-capture-hash').addEventListener('click', () => {
    if (page?.fingerprint) navigator.clipboard.writeText(
      `Svenbot normalized capture SHA-256: ${page.fingerprint}\n${page.page_label}`);
  });
  byId('copy-id').addEventListener('click', () => navigator.clipboard.writeText(chrome.runtime.id));
  byId('show-analysis-receipt').addEventListener('click', showAnalysisReceipt);
  byId('copy-answer').addEventListener('click', () => navigator.clipboard.writeText(byId('answer').textContent));
  byId('ask-form').addEventListener('submit', analyze);
  byId('clear').addEventListener('click', () => {
    if (controller) controller.abort();
    ++captureEpoch;
    capturePending = false;
    setPage(null);byId('question').value='';
  });
  document.querySelectorAll('[data-question]').forEach(node => node.addEventListener('click', () => {
    byId('question').value = node.dataset.question;
    byId('question').focus();
  }));
  const previous = await chrome.storage.session.get('pairingToken');
  if (previous.pairingToken && !pairingBusy && !paired) {
    byId('token').value=previous.pairingToken;
    // No silent server call: user must explicitly reconnect.
    status('Previous session pairing is available. Click Connect to verify it.');
  }
  refresh();
}
bootstrap().catch(e => status(`Initialization failed: ${e.message}`));
