import React from 'react';

/** Space itself can make a mouse-clicked button match :focus-visible. Remember how it got focus. */
export function useTabbedFocus() {
  const tabbed = React.useRef(typeof document !== 'undefined' && Boolean(document.activeElement?.matches('button:focus-visible, a:focus-visible, [role=button]:focus-visible')));
  React.useEffect(() => {
    const byKey = (e: KeyboardEvent) => { if (e.key === 'Tab') tabbed.current = true; };
    const byPointer = () => { tabbed.current = false; };
    window.addEventListener('keydown', byKey, true);
    window.addEventListener('pointerdown', byPointer, true);
    return () => { window.removeEventListener('keydown', byKey, true); window.removeEventListener('pointerdown', byPointer, true); };
  }, []);
  return tabbed;
}
