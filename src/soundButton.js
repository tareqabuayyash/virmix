// زر الصوت في زاوية المقطع، نفسه في الخلاصة والصفحة الشخصية. aria-pressed: يُسمع الآن.
const SOUND_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path class="on" d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/><path class="off" d="m16 9.5 5 5M21 9.5l-5 5"/></svg>`;

/** مخفي حتى يعمل الفيديو. */
export function addSoundButton(frame, onClick) {
  const button = document.createElement("button");
  Object.assign(button, { type: "button", className: "clip-sound", innerHTML: SOUND_ICON, hidden: true });
  button.setAttribute("aria-label", "الصوت");
  button.addEventListener("click", onClick);
  frame.append(button);
  return button;
}
