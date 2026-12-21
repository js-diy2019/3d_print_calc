import { t } from '../i18n/index.js';
import { renderLibrary } from './library.js';

export const customerFields = () => [
  {
    name: 'name',
    label: t('customers.name'),
    kind: 'text',
    required: true,
    maxLength: 200,
    wide: true,
  },
  { name: 'email', label: t('customers.email'), kind: 'email', maxLength: 254 },
  { name: 'address', label: t('customers.address'), kind: 'textarea', maxLength: 1000 },
  { name: 'notes', label: t('customers.notes'), kind: 'textarea', maxLength: 2000 },
];

export function render(container) {
  return renderLibrary(container, {
    path: '/customers',
    listKey: 'customers',
    itemKey: 'customer',
    title: t('customers.title'),
    newTitle: t('customers.newTitle'),
    empty: t('customers.empty'),
    fields: customerFields(),
    defaults: {},
    archivable: false,
    confirmDelete: (c) => t('customers.confirmDelete', { name: c.name }),
    details: (c) => [c.email, c.address?.split('\n').join(', ')].filter(Boolean),
  });
}
