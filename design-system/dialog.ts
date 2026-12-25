// React 19 calls the ref cleanup while the opener is still available.
export function showDialog(node: HTMLDialogElement | null) {
  if (!node) return;
  node.showModal();
  return () => node.close();
}
