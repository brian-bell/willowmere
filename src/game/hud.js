import { QUESTS, journalEntries } from "../content/journal.js";

// The village's HTML overlay: toasts, the quest card and inventory, the
// conversation box, the journal and the modal dialogs.

const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];

// The overlay each dialog is (src/engine/states.js).
const MODALS = { journal: "journal", "settings-dialog": "pause" };

/**
 * `state` is the save the counters show, counted again at every `quest`
 * event. `states` hears when a conversation or a dialog opens and closes.
 * Focus returns to `canvas` when they close.
 */
export function createHud({ canvas, state, states, events }) {
  let toastTimeout,
    dialogue = null,
    welcomeDone,
    retireTimeout;
  function toast(message) {
    $("#toast").textContent = message;
    $("#toast").classList.add("show");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => $("#toast").classList.remove("show"), 3600);
  }
  function updateUI() {
    const complete = Object.values(state.quests).every(Boolean);
    $("#game").classList.toggle("quest-complete", complete);
    // A finished welcome leaves the screen for the journal. Finished just now,
    // the card keeps its tick a moment first; a save that loads finished never
    // shows it.
    if (complete !== welcomeDone) {
      const loading = welcomeDone === undefined;
      welcomeDone = complete;
      clearTimeout(retireTimeout);
      if (!complete || loading) $(".quest-card").hidden = complete;
      else retireTimeout = setTimeout(() => ($(".quest-card").hidden = true), 4000);
    }
    for (const [key, done] of Object.entries(state.quests))
      $(`[data-quest="${key}"]`).classList.toggle("done", done);
    $("#quest-count").textContent =
      `${Object.values(state.quests).filter(Boolean).length} / ${QUESTS.length}`;
    $("#flower-count").textContent = `${Math.min(state.flowers, 3)}/3`;
    $("#inventory-flower").textContent = state.flowers;
    $("#inventory-seed").textContent = state.seeds;
    $("#coin-count").textContent = state.coins;
  }
  events.on("quest", updateUI);
  function openDialogue(name, lines, onFinish) {
    states.open("dialogue");
    dialogue = { name, lines, index: 0, onFinish };
    $("#speaker").textContent = name;
    $("#dialogue-text").textContent = lines[0];
    $("#dialogue-next").innerHTML =
      lines.length > 1 ? "Continue <span>→</span>" : "Lovely <span>✓</span>";
    $("#dialogue").hidden = false;
    $("#dialogue-next").focus();
  }
  function nextDialogue() {
    if (!dialogue) return;
    dialogue.index++;
    if (dialogue.index < dialogue.lines.length) {
      $("#dialogue-text").textContent = dialogue.lines[dialogue.index];
      $("#dialogue-next").innerHTML =
        dialogue.index === dialogue.lines.length - 1
          ? "Lovely <span>✓</span>"
          : "Continue <span>→</span>";
    } else {
      const finish = dialogue.onFinish;
      dismissDialogue();
      finish?.();
      canvas.focus();
    }
  }
  /** Closes the conversation without finishing it. */
  function dismissDialogue() {
    dialogue = null;
    $("#dialogue").hidden = true;
    states.close("dialogue");
  }
  function refreshJournal(here) {
    $("#journal-content").replaceChildren(
      ...journalEntries(state, here).map(([title, body]) => {
        const d = document.createElement("div");
        d.className = "journal-entry";
        const b = document.createElement("b");
        b.textContent = title;
        const s = document.createElement("span");
        s.textContent = body;
        d.append(b, s);
        return d;
      }),
    );
  }
  /** Opens the dialog with this id, or closes it when it is open. */
  function openModal(id) {
    const d = document.getElementById(id);
    if (d.open) closeModal();
    else if (states.open(MODALS[id])) d.showModal();
  }
  /** Closes the open dialog, if there is one. */
  function closeModal() {
    for (const [id, overlay] of Object.entries(MODALS)) {
      document.getElementById(id).close();
      states.close(overlay);
    }
  }
  /** Wires the conversation button and the dialogs' close and backdrop clicks. */
  function bindControls() {
    $("#dialogue-next").onclick = nextDialogue;
    $$(".close-modal").forEach((b) => (b.onclick = closeModal));
    for (const [id, overlay] of Object.entries(MODALS)) {
      const d = document.getElementById(id);
      d.addEventListener("click", (e) => {
        if (e.target === d) {
          const r = d.getBoundingClientRect();
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
            closeModal();
        }
      });
      // The browser closes a dialog itself when Escape is pressed in one of
      // its fields. The event comes late, when the dialog may be open again.
      d.addEventListener("close", () => {
        if (d.open) return;
        states.close(overlay);
        canvas.focus();
      });
    }
  }
  return {
    toast,
    updateUI,
    openModal,
    closeModal,
    refreshJournal,
    bindControls,
    openDialogue,
    nextDialogue,
    dismissDialogue,
  };
}
