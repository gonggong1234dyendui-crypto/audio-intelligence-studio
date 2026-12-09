export const $ = id => document.getElementById(id);

export function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined && text !== null) el.textContent = String(text);
  if (className) el.className = className;
  return el;
}

export function button(text, onClick, className = 'small-button') {
  const item = node('button', text, className);
  item.type = 'button';
  item.addEventListener('click', onClick);
  return item;
}

export function option(value, text) { return new Option(text, value); }
export function set(id, value) { if ($(id) && $(id).textContent !== String(value)) $(id).textContent = String(value); }
export function disable(id, condition) { if ($(id)) $(id).disabled = !!condition; }
export function listen(id, kind, listener) { $(id)?.addEventListener(kind, listener); }
export function bytes(value) {
  if (!Number.isFinite(value)) return 'Unavailable';
  return value >= 1e9 ? (value / 1e9).toFixed(2) + ' GB' : (value / 1e6).toFixed(1) + ' MB';
}
export function time(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  const h = Math.floor(n/3600);
  return (h ? h + ':' : '') + String(Math.floor(n/60)%60).padStart(2,'0') + ':' + String(n%60).padStart(2,'0');
}
export function labelSpeaker(id) { return Number(id) > 0 ? 'Speaker ' + String(id).padStart(3,'0') : 'Unknown speaker'; }
export function metrics(id, pairs) {
  const host = $(id);
  if (!host) return;
  if (host.childElementCount !== pairs.length || host.firstChild?.firstChild?.textContent !== pairs[0]?.[0]) {
    host.replaceChildren(...pairs.map(([key,value]) => {
      const row = node('div', null, 'metric-row');
      row.append(node('dt', key), node('dd', value));
      return row;
    }));
  } else {
    pairs.forEach(([key,value],i) => {
      const row = host.children[i];
      if (row.firstChild.textContent !== key) row.firstChild.textContent = key;
      if (row.lastChild.textContent !== String(value)) row.lastChild.textContent = value;
    });
  }
}
export function save(blob, filename) {
  const a = node('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
