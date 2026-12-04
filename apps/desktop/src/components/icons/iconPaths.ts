export type IconName =
  | 'arrow-left'
  | 'download'
  | 'close'
  | 'trash'
  | 'clipboard'
  | 'clipboard-copy'
  | 'clipboard-paste'
  | 'image'
  | 'plus'
  | 'folder'
  | 'settings'
  | 'search'
  | 'minimize'
  | 'maximize'
  | 'restore'
  | 'warning-triangle'
  | 'info-circle'
  | 'spinner'
  | 'check'
  | 'clock'
  | 'list'
  | 'undo'
  | 'x-circle'
  | 'drag-handle'
  | 'cursor'
  | 'rectangle'
  | 'polygon'
  | 'circle-dot'
  | 'diagonal'
  | 'rotate-rect'
  | 'lock'
  | 'lock-open'
  | 'pencil'
  | 'chevron-down'
  | 'refresh'
  | 'magic-wand'
  | 'eye'
  | 'eye-off'
  | 'circle'
  | 'ellipse'
  | 'fixed-obb'
  | 'line-obb';

export const iconPaths: Record<IconName, string> = {
  'arrow-left': '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',

  download:
    '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',

  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',

  trash:
    '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>',

  clipboard:
    '<path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/>',

  'clipboard-copy':
    '<rect x="8" y="2" width="12" height="14" rx="2"/><path d="M16 2v4a2 2 0 002 2h4"/><path d="M4 8v12a2 2 0 002 2h12"/>',

  'clipboard-paste':
    '<path d="M16 4h2a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/><path d="M9 14l2 2 4-4"/>',

  image:
    '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',

  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',

  folder: '<path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/>',

  settings:
    '<path d="M12.22 2h-.44a2 2 0 00-2 2v.18a2 2 0 01-1 1.73l-.43.25a2 2 0 01-2 0l-.15-.08a2 2 0 00-2.73.73l-.22.38a2 2 0 00.73 2.73l.15.1a2 2 0 011 1.72v.51a2 2 0 01-1 1.74l-.15.09a2 2 0 00-.73 2.73l.22.38a2 2 0 002.73.73l.15-.08a2 2 0 012 0l.43.25a2 2 0 011 1.73V20a2 2 0 002 2h.44a2 2 0 002-2v-.18a2 2 0 011-1.73l.43-.25a2 2 0 012 0l.15.08a2 2 0 002.73-.73l.22-.39a2 2 0 00-.73-2.73l-.15-.08a2 2 0 01-1-1.74v-.5a2 2 0 011-1.74l.15-.09a2 2 0 00.73-2.73l-.22-.38a2 2 0 00-2.73-.73l-.15.08a2 2 0 01-2 0l-.43-.25a2 2 0 01-1-1.73V4a2 2 0 00-2-2z"/><circle cx="12" cy="12" r="3"/>',

  minimize: '<rect x="4" y="11" width="16" height="2" fill="currentColor" stroke="none"/>',

  maximize: '<rect x="4" y="4" width="16" height="16" rx="2"/>',

  restore:
    '<rect x="6" y="2" width="14" height="14" rx="2"/><rect x="2" y="6" width="14" height="14" rx="2"/>',

  'warning-triangle':
    '<path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',

  'info-circle':
    '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',

  spinner: '<circle cx="12" cy="12" r="10" opacity="0.25"/><path d="M12 2a10 10 0 019.95 9"/>',

  clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 13.8"/>',
  list:
    '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
  undo: '<polyline points="2 5 2 11 8 11"/><path d="M4.2 15a8.5 8.5 0 1 0 2-8.9L2 11"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',

  'x-circle':
    '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',

  'drag-handle':
    '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',

  cursor: '<path d="M4 4l7.07 17 2.51-7.39L21 11.07z"/>',

  rectangle: '<rect x="3" y="3" width="18" height="18" rx="2"/>',

  polygon: '<polygon points="12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5"/>',

  'circle-dot':
    '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',

  diagonal: '<line x1="4" y1="20" x2="20" y2="4"/>',

  'rotate-rect':
    '<rect x="5" y="5" width="14" height="14" rx="1" transform="rotate(15 12 12)"/><path d="M12 2a10 10 0 0 1 7.07 2.93" fill="none"/><polyline points="12 2 12 5 9 3"/>',

  lock: '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>',

  'lock-open':
    '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 019.9-1"/>',

  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',

  pencil: '<path d="M17 3a2.828 2.828 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>',

  'chevron-down': '<polyline points="6 9 12 15 18 9"/>',
  refresh:
    '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M3 21v-5h5"/>',
  'magic-wand':
    '<path d="M15 4V2"/><path d="M15 16v-2"/><path d="M8 9h2"/><path d="M20 9h2"/><path d="M17.8 11.8L19 13"/><path d="M15 9h.01"/><path d="M17.8 6.2L19 5"/><path d="M3 21l9-9"/><path d="M12.2 6.2L11 5"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off':
    '<path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>',

  circle: '<circle cx="12" cy="12" r="9"/>',

  ellipse: '<ellipse cx="12" cy="12" rx="10" ry="6"/>',

  'fixed-obb':
    '<rect x="5" y="5" width="14" height="14" rx="1" transform="rotate(15 12 12)"/><path d="M12 2a10 10 0 0 1 7.07 2.93" fill="none"/><polyline points="12 2 12 5 9 3"/><rect x="9" y="17" width="6" height="2" rx="0.5" transform="rotate(15 12 18)"/>',

  'line-obb':
    '<line x1="4" y1="20" x2="20" y2="4" stroke-width="2"/><polyline points="17 4 20 4 20 7"/>',
};
