// A passing note at the edge of the screen.

const SHOWN_FOR = 3600; // milliseconds
let hiding;

/** Shows `message` in the page's #toast, in place of any note still there. */
export function toast(message) {
  const note = document.querySelector("#toast");
  note.textContent = message;
  note.classList.add("show");
  clearTimeout(hiding);
  hiding = setTimeout(() => note.classList.remove("show"), SHOWN_FOR);
}
