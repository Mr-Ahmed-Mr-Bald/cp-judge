/** Fragment links must stay within the statement despite the app's base href. */
export function followStatementAnchor(event: MouseEvent): void {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const source = event.target as Element | null;
  const container = event.currentTarget as HTMLElement | null;
  const anchor = source?.closest('a[href^="#"]');
  if (!anchor || !container?.contains(anchor)) return;
  const fragment = anchor.getAttribute('href')?.slice(1);
  if (!fragment) return;
  const destination = Array.from(container.querySelectorAll<HTMLElement>('[id]')).find(
    (element) => element.id === fragment,
  );
  if (!destination) return;
  event.preventDefault();
  destination.scrollIntoView({ block: 'center' });
  // Keep keyboard users at the destination as well as moving the viewport.
  if (!destination.hasAttribute('tabindex')) destination.setAttribute('tabindex', '-1');
  destination.focus({ preventScroll: true });
}
