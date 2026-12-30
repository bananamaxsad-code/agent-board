export const $ = (id) => document.getElementById(id);
export function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

export function button(text, className, onClick) {
  const element = node('button', className, text);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

// Small stroke icons share the same 24-unit grid in the rail, dialogs and actions.
const paths = {
  compose: 'M13 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6 M17 3.5a2.45 2.45 0 0 1 3.5 3.5L12 15.5l-4 1 1-4Z',
  chat: 'M21 11.5a8.8 8.8 0 0 1-9 8.5 10 10 0 0 1-4-.8L3 21l1.4-5A8 8 0 0 1 3 11.5a9 8.5 0 0 1 18 0Z M8 10h8m-8 4h5',
  clock: 'M3 11A9 9 0 1 1 5 18 M3 5v6h6 M12 7v5l3 2',
  agents: 'M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1 M12.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4.5a3.5 3.5 0 0 1 0 6.5 M18 14a5 5 0 0 1 4 5v1',
  layers: 'm2.5 7 9.5-5 9.5 5-9.5 5Z M3 12l9 5 9-5 M3 17l9 5 9-5',
  bookmark: 'M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4.5L5 21Z',
  settings: 'm10 2 4 0 .8 2.4 2 .9 2.3-1 2.1 3.6-1.6 1.9v4.4l1.6 1.9-2.1 3.6-2.3-1-2 .9L14 22h-4l-.8-2.4-2-.9-2.3 1-2.1-3.6 1.6-1.9V9.8L2.8 7.9l2.1-3.6 2.3 1 2-.9Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  sidebar: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16',
  refresh: 'M21 4v6h-6 M3 20v-6h6 M3.6 9A8.8 8.8 0 0 1 19 6.5l2 3.5 M20.4 15A8.8 8.8 0 0 1 5 17.5L3 14',
  search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM16 16l5 5',
  right: 'm9 6 6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  folder: 'M2.5 7V6A2 2 0 0 1 4.5 4H9l2.5 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2ZM3 10h18',
  github: 'M8 21v-3c-3.8 1.1-4.3-1.9-5.5-2.5 M16 21v-4a3 3 0 0 0-1-2.3c3.5-.4 6-1.9 6-6a5.6 5.6 0 0 0-1.6-4 5 5 0 0 0-.1-3.2 9 9 0 0 0-4 1.4 15 15 0 0 0-6.6 0 9 9 0 0 0-4-1.4 5 5 0 0 0-.1 3.2 5.6 5.6 0 0 0-1.6 4c0 4.1 2.5 5.6 6 6A3 3 0 0 0 8 17v4',
  lock: 'M6.5 10h11a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0v3M12 15v2',
  spark: 'M10 3c1 6 2 8 8 9-6 1-7 3-8 9-1-6-2-8-8-9 6-1 7-3 8-9ZM19 2v5m-2.5-2.5h5M19 17v4m-2-2h4',
  star: 'm12 2 3 6.5 7 1-5 5 1.2 7-6.2-3.4-6.2 3.4 1.2-7-5-5 7-1Z',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  trash: 'M3 6h18M9 6V3h6v3m-10 0 1.4 15h11.2L19 6M10 10v7m4-7v7',
  copy: 'M8 8h13v13H8ZM4 16H3V3h13v1',
  codex: 'M12 2 21 7v10l-9 5-9-5V7ZM7.5 9.5l3 2.5-3 2.5m5 0h4',
  opencode: 'M4 3h16v18H4z M9 8h6v8H9z',
  dot: 'M12 2v20M2 12h20M5 5l14 14M5 19 19 5M8.2 3l7.6 18M3 15.8 21 8.2M3 8.2 21 15.8M8.2 21l7.6-18',
};
const ns = 'http://www.w3.org/2000/svg';
function svg(tag, attributes) {
  const element = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}
export function icon(name) {
  const result = svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' });
  result.append(svg('path', { d: paths[name] }));
  return result;
}
export function iconButton(name, label, action) {
  const control = button('', 'icon-btn', action);
  control.append(icon(name));
  control.title = label;
  control.setAttribute('aria-label', label);
  return control;
}

let timer;
export function toast(text) {
  clearTimeout(timer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  timer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

export function setTab(bar, value, focus = false) {
  const controls = [...bar.querySelectorAll('button')];
  for (const tab of controls) {
    const active = tab.dataset.tab === value;
    tab.setAttribute('aria-pressed', active);
    if (active && focus) tab.focus();
    if (bar.id !== 'skill-tabs') $(tab.dataset.tab).hidden = !active;
  }
  bar.dataset.index = controls.findIndex((tab) => tab.dataset.tab === value);
  bar.dataset.value = value;
  bar.dispatchEvent(new Event('tabchange'));
}

export function openDialog(id, field) {
  if (!$(id).open) $(id).showModal();
  if (field) $(field).focus();
}

export function setupUI() {
  for (const marker of document.querySelectorAll('[data-icon]')) marker.replaceChildren(icon(marker.dataset.icon));
  for (const dialog of document.querySelectorAll('dialog')) {
    if (dialog.id !== 'commands-dialog') {
      dialog.querySelector('header').append(iconButton('close', 'Закрыть', () => dialog.close()));
    }
    for (const control of dialog.querySelectorAll('[data-close]')) control.onclick = () => dialog.close();
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
  }
  for (const bar of document.querySelectorAll('.tabs')) {
    bar.setAttribute('role', 'group');
    const tabs = [...bar.querySelectorAll('button')];
    tabs.forEach((tab, i) => {
      tab.onclick = () => setTab(bar, tab.dataset.tab);
      tab.onkeydown = (event) => {
        const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[event.key];
        if (to == null) return;
        event.preventDefault();
        tabs[(to + tabs.length) % tabs.length].focus();
      };
    });
    setTab(bar, tabs[0].dataset.tab);
  }
  // An interference pattern derived from the app's pulse mark. No idle animation.
  const wave = svg('g', { fill: 'none', stroke: 'url(#fade)' });
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    let d = '';
    for (let x = 0; x <= 480; x += 2) {
      const dx = (x - 239) / 140;
      const scale = Math.exp(-dx * dx) * (27 + 17 * Math.cos(t * 3.14));
      const y = 60 + scale * Math.sin(dx * 5 + t * 3.65 - .5) + (t - .5) * 13 * Math.cos(dx * 4);
      d += `${x === 0 ? 'M' : 'L'}${x},${y.toFixed(2)}`;
    }
    wave.append(svg('path', { d, opacity: .20 + .56 * (1 - t) ** 3, 'stroke-width': .85 }));
    if (i === 0) wave.append(svg('path', { d, 'stroke-width': 3, opacity: '.45', filter: 'url(#glow)' }));
  }
  $('signal').append(wave);
}
