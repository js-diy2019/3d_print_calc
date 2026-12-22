// Spec-driven forms: each field declares its kind, the form handles German number input,
// unit conversion (euros ↔ cents, % ↔ fraction), validation and server field errors.
import { h, replace, message } from './dom.js';
import { t, has } from './i18n/index.js';
import { ApiError } from './api.js';
import { normalizeHex } from './color.js';
import { parseNumber, toInputNumber, centsToInput, formatNumber } from './format.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
let idCounter = 0;

/** Turn the stored value into the text shown in the input. */
function toDisplay(field, value) {
  if (value === null || value === undefined) return '';
  switch (field.kind) {
    case 'money':
      return centsToInput(value);
    case 'percent':
      return toInputNumber(value * 100);
    case 'number':
    case 'integer':
      return toInputNumber(value);
    default:
      return String(value);
  }
}

/** Parse and validate one field. Returns { value } or { error: [key, params] }. */
function readField(field, input) {
  if (field.kind === 'checkbox') return { value: input.checked };

  const raw = field.kind === 'password' ? input.value : input.value.trim();
  if (raw === '') {
    if (field.required) return { error: ['validation.required'] };
    return { value: field.kind === 'select' ? raw : null };
  }

  if (['text', 'textarea', 'email', 'password', 'select'].includes(field.kind)) {
    if (field.maxLength && raw.length > field.maxLength) {
      return { error: ['validation.tooLong', { max: field.maxLength }] };
    }
    if (field.minLength && raw.length < field.minLength) {
      return { error: [field.minLengthMessage ?? 'validation.invalid'] };
    }
    if (field.kind === 'email' && !EMAIL.test(raw)) return { error: ['validation.email'] };
    return { value: raw };
  }

  if (field.kind === 'color') {
    const value = normalizeHex(raw);
    return value ? { value } : { error: ['validation.color'] };
  }

  // numeric kinds
  const number = parseNumber(raw);
  if (Number.isNaN(number)) return { error: ['validation.number'] };
  const shown = (v) => formatNumber(v, 4);
  const min = field.min ?? 0;
  if (number < min) return { error: ['validation.min', { min: shown(min) }] };
  if (field.max !== undefined && number > field.max) {
    return { error: ['validation.max', { max: shown(field.max) }] };
  }
  if (field.below !== undefined && number >= field.below) {
    return { error: ['validation.below', { max: shown(field.below) }] };
  }
  switch (field.kind) {
    case 'integer':
      if (!Number.isInteger(number)) return { error: ['validation.integer'] };
      return { value: number };
    case 'money':
      return { value: Math.round(number * 100) };
    case 'percent':
      // avoid float noise like 0.07000000000000001
      return { value: Number((number / 100).toFixed(8)) };
    default:
      return { value: number };
  }
}

function buildInput(field, id, value) {
  const common = { id, name: field.name, 'aria-describedby': `${id}-hint ${id}-error` };
  switch (field.kind) {
    case 'textarea':
      return h('textarea', { ...common, rows: field.rows ?? 3, value: value ?? '' });
    case 'select':
      return h(
        'select',
        common,
        field.options.map((option) =>
          h('option', { value: option.value, selected: option.value === value }, option.label),
        ),
      );
    case 'checkbox':
      return h('input', { ...common, type: 'checkbox', checked: Boolean(value) });
    case 'email':
    case 'password':
      return h('input', {
        ...common,
        type: field.kind,
        value: value ?? '',
        autocomplete: field.autocomplete,
        required: field.required,
      });
    case 'text':
    case 'color':
      return h('input', {
        ...common,
        type: 'text',
        value: value ?? '',
        placeholder: field.placeholder,
        autocomplete: field.autocomplete ?? 'off',
      });
    default:
      // numbers as text with a decimal keyboard: accepts the German comma
      return h('input', {
        ...common,
        type: 'text',
        inputmode: field.kind === 'integer' ? 'numeric' : 'decimal',
        value: toDisplay(field, value),
        placeholder: field.placeholder,
        autocomplete: 'off',
      });
  }
}

/** Color picker next to the text input. The text input holds the value, so it can stay empty. */
function colorControl(input, field) {
  const picker = h('input', {
    type: 'color',
    'aria-label': t('common.pickColor', { label: field.label }),
    onInput: () => {
      input.value = picker.value.toUpperCase();
    },
  });
  const sync = () => {
    const value = normalizeHex(input.value);
    picker.value = (value ?? '#FFFFFF').toLowerCase();
    picker.classList.toggle('color-empty', !value);
  };
  input.addEventListener('input', sync);
  picker.addEventListener('input', sync);
  sync();
  return h('div', { class: 'color-input' }, picker, input);
}

/**
 * Build a form.
 * @param {object} options
 * @param {object[]} options.fields   field specs: { name, label, kind, required, hint, unit, … }
 * @param {object} [options.values]   initial values (stored units: cents, fractions)
 * @param {string} options.submitLabel
 * @param {(values: object) => Promise<void>} options.onSubmit  may throw ApiError
 * @param {() => void} [options.onCancel]
 * @param {string} [options.cancelLabel]  text of the cancel button (default "Abbrechen")
 * @param {(values: object) => [string, string] | null} [options.validate]  extra check → [field, messageKey]
 */
export function createForm({
  fields,
  values = {},
  submitLabel,
  onSubmit,
  onCancel,
  cancelLabel,
  validate,
}) {
  const status = h('div', { class: 'form-status', 'aria-live': 'polite' });
  const rows = new Map();

  const groups = [];
  for (const field of fields) {
    if (field.section) {
      groups.push(h('h3', { class: 'form-section' }, field.section));
      continue;
    }
    const id = `f${++idCounter}`;
    const input = buildInput(field, id, values[field.name]);
    const error = h('p', { class: 'field-error', id: `${id}-error` });
    const label =
      field.kind === 'checkbox'
        ? h('label', { class: 'checkbox', for: id }, input, h('span', {}, field.label))
        : h(
            'label',
            { for: id },
            field.label,
            !field.required && field.showOptional
              ? h('span', { class: 'muted' }, ` (${t('common.optional')})`)
              : null,
          );
    const control =
      field.kind === 'checkbox'
        ? null
        : field.unit
          ? h('div', { class: 'input-unit' }, input, h('span', { class: 'unit' }, field.unit))
          : field.kind === 'color'
            ? colorControl(input, field)
            : input;
    const row = h(
      'div',
      { class: `field${field.wide || field.kind === 'textarea' ? ' field-wide' : ''}` },
      label,
      control,
      field.hint ? h('p', { class: 'hint', id: `${id}-hint` }, field.hint) : null,
      error,
    );
    rows.set(field.name, { field, input, error, row, initial: input.value });
    groups.push(row);
  }

  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, submitLabel);
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    status,
    h('div', { class: 'form-grid' }, groups),
    h(
      'div',
      { class: 'form-actions' },
      submit,
      onCancel
        ? h(
            'button',
            { type: 'button', class: 'btn', onClick: onCancel },
            cancelLabel ?? t('action.cancel'),
          )
        : null,
    ),
  );

  function setError(name, text) {
    const entry = rows.get(name);
    if (!entry) return false;
    entry.error.textContent = text ?? '';
    entry.row.classList.toggle('has-error', Boolean(text));
    if (text) entry.input.setAttribute('aria-invalid', 'true');
    else entry.input.removeAttribute('aria-invalid');
    return true;
  }

  function clearErrors() {
    for (const name of rows.keys()) setError(name, null);
    replace(status);
  }

  function showStatus(text, type) {
    replace(status, message(text, type));
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors();

    const result = {};
    let firstInvalid = null;
    for (const [name, { field, input }] of rows) {
      const { value, error } = readField(field, input);
      if (error) {
        setError(name, t(...error));
        firstInvalid ??= input;
      } else result[name] = value;
    }
    if (!firstInvalid && validate) {
      const problem = validate(result);
      if (problem) {
        setError(problem[0], t(problem[1]));
        firstInvalid = rows.get(problem[0]).input;
      }
    }
    if (firstInvalid) {
      showStatus(t('validation.summary'), 'error');
      firstInvalid.focus();
      return;
    }

    submit.disabled = true;
    try {
      await onSubmit(result);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      let marked = false;
      for (const { field, code } of error.fields)
        marked = setError(field, t(serverFieldError(code))) || marked;
      const key = `error.${error.code}`;
      showStatus(marked ? t('validation.summary') : t(has(key) ? key : 'error.generic'), 'error');
    } finally {
      submit.disabled = false;
    }
  });

  /** Fill some fields (stored units); fields that are not named keep their value. */
  function setValues(newValues) {
    for (const [name, value] of Object.entries(newValues)) {
      const entry = rows.get(name);
      if (!entry) continue;
      if (entry.field.kind === 'checkbox') entry.input.checked = Boolean(value);
      else entry.input.value = toDisplay(entry.field, value);
      entry.input.dispatchEvent(new Event('input'));
      setError(name, null);
    }
  }

  /** Whether the field differs from the value the form was opened with. */
  const isChanged = (name) => rows.get(name).input.value !== rows.get(name).initial;
  const focus = (name) => rows.get(name).input.focus();

  return { element: form, showStatus, setError, setValues, isChanged, focus };
}

/** i18n key for a field error code from the server (zod issue codes and our own). */
const SERVER_FIELD_ERRORS = {
  too_small: 'validation.tooSmall',
  too_big: 'validation.tooBig',
  invalid_type: 'validation.required',
  invalid_format: 'validation.email',
  invalid_value: 'validation.choose',
  not_found: 'validation.notFound',
};

export function serverFieldError(code) {
  return SERVER_FIELD_ERRORS[code] ?? 'validation.invalid';
}

/** Text for an ApiError (or anything else) in German. */
export function errorText(error) {
  const key = `error.${error?.code}`;
  return t(has(key) ? key : 'error.generic');
}
