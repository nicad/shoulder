// Proof of concept: list Chrome's windows, with their names, and tabs.
// Read-only: it changes nothing in Chrome and won't start it.
//
//   osascript -l JavaScript plans/poc_chrome_windows.js              windows and timings
//   osascript -l JavaScript plans/poc_chrome_windows.js tabs         every tab too
//   osascript -l JavaScript plans/poc_chrome_windows.js find WORDS   matching windows and tabs
//   osascript -l JavaScript plans/poc_chrome_windows.js names        id<TAB>name, named windows only
//
// CHROME_PID=123 addresses one Chrome by process id.

function collect(app) {
  const timings = [];
  const timed = (label, f) => {
    const start = Date.now();
    const v = f();
    timings.push([label, Date.now() - start]);
    return v;
  };
  // Each call is one Apple event for all windows, not one per window or tab.
  const ws = app.windows;
  for (let attempt = 0; attempt < 2; attempt++) {
    timings.length = 0;
    const ids = timed('ids', () => ws.id());
    const names = timed('names', () => ws.givenName());
    const modes = timed('modes', () => ws.mode());
    const order = timed('order', () => ws.index());
    const active = timed('active tabs', () => ws.activeTabIndex());
    const titles = timed('tab titles', () => ws.tabs.title());
    const urls = timed('tab urls', () => ws.tabs.url());
    const after = timed('ids again', () => ws.id());
    const aligned = [names, modes, order, active, titles, urls].every(a => a.length === ids.length) &&
      titles.every((t, i) => t.length === urls[i].length);
    // A window or tab that opened or closed meanwhile shifts the lists.
    if (!aligned || ids.join() !== after.join()) continue;
    const windows = ids.map((id, i) => ({
      id: String(id), name: names[i] || '', incognito: modes[i] === 'incognito', order: order[i],
      tabs: titles[i].map((title, j) => ({ title: title || '', url: urls[i][j] || '', active: j + 1 === active[i] })),
    }));
    windows.sort((a, b) => a.order - b.order);
    return { windows: windows.filter(w => !w.incognito), skipped: windows.filter(w => w.incognito).length, timings };
  }
  throw new Error('windows or tabs kept changing while reading; try again');
}

const clean = s => s.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');

function heading(w) {
  const active = w.tabs.find(t => t.active);
  const name = w.name || '(unnamed: ' + ((active && active.title) || 'untitled') + ')';
  return clean(name) + '  (' + w.tabs.length + ' tabs, id ' + w.id + ')';
}

const tabLine = t => '  ' + (t.active ? '•' : ' ') + ' ' + clean(t.title || '(untitled)') + ' — ' + clean(t.url);

function report(r, mode, words) {
  const out = [];
  if (mode === 'names') {
    return r.windows.filter(w => w.name).map(w => w.id + '\t' + clean(w.name)).join('\n');
  }
  const terms = words.map(w => w.toLowerCase());
  const matches = s => terms.every(t => s.toLowerCase().includes(t));
  let found = 0;
  for (const w of r.windows) {
    let tabs = mode === 'windows' ? [] : w.tabs;
    if (mode === 'find') {
      tabs = w.tabs.filter(t => matches(t.title + ' ' + t.url));
      if (!tabs.length && !matches(w.name)) continue;
      found += tabs.length;
    }
    out.push(heading(w), ...tabs.map(tabLine));
  }
  const total = r.windows.reduce((n, w) => n + w.tabs.length, 0);
  const named = r.windows.filter(w => w.name).length;
  out.push('', r.windows.length + ' windows (' + named + ' named), ' + total + ' tabs' +
    (mode === 'find' ? ', ' + found + ' tabs match' : '') +
    (r.skipped ? ', ' + r.skipped + ' incognito windows left out' : ''));
  out.push('read in ' + r.timings.reduce((n, t) => n + t[1], 0) + ' ms: ' +
    r.timings.map(t => t[0] + ' ' + t[1]).join(', '));
  return out.join('\n');
}

function run(argv) {
  const mode = argv[0] || 'windows';
  const words = argv.slice(1).join(' ').split(/\s+/).filter(Boolean);
  if (!['windows', 'tabs', 'find', 'names'].includes(mode) || (mode === 'find' && !words.length)) {
    return 'usage: poc_chrome_windows.js [windows | tabs | find WORDS | names]';
  }
  ObjC.import('stdlib');
  let pid = 0;
  try { pid = Number($.getenv('CHROME_PID')); } catch (e) {}
  const app = Application(pid || 'Google Chrome');
  if (!app.running()) return "Chrome isn't running";
  return report(collect(app), mode, words);
}
