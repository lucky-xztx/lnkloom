const apple = /Mac|iPhone|iPad/i.test(navigator.platform);
export const altKey = apple ? 'Option' : 'Alt';

export function shortcut(...keys: (string | number)[]) {
  return [apple ? '⌘' : 'Ctrl', ...keys].join(' + ');
}
