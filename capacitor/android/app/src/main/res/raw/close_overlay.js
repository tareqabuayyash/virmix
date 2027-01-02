// Back button: closes the top menu or dialog the way Escape does. Returns true if it used the press.
(() => {
  const openMenu = '[aria-haspopup][aria-expanded="true"]';
  const menus = document.querySelectorAll(openMenu).length;
  if (menus) {
    const escape = { key: "Escape", bubbles: true, cancelable: true };
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", escape));
    if (document.querySelectorAll(openMenu).length < menus) return true;
  }
  const dialog = [...document.querySelectorAll("dialog[open]")].pop();
  if (!dialog) return false;
  // The page may refuse (a delete in progress) or close it itself
  if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
  return true;
})()
