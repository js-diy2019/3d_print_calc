// Tiny helpers to build DOM elements without innerHTML (user data is always set as text).

/**
 * h('button', { class: 'btn', onClick: fn, disabled: true }, 'Text', childElement)
 * Event handlers: on<Event>. `null`, `undefined` and `false` props or children are skipped.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'value' || key === 'checked') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/** Replace all children of `el`. */
export function replace(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

/** A small square in the color `hex` ("#RRGGBB"); null or undefined → a crossed-out square. */
export function colorSwatch(hex) {
  const el = h('span', {
    class: `color-swatch${hex ? '' : ' color-swatch-none'}`,
    'aria-hidden': 'true',
  });
  // set as a property: the Content Security Policy blocks style attributes
  if (hex) el.style.backgroundColor = hex;
  return el;
}

/** A status message box; `type` is "error", "success", "warn" or "info". */
export function message(text, type = 'info') {
  return h(
    'p',
    { class: `message message-${type}`, role: type === 'error' ? 'alert' : 'status' },
    text,
  );
}
