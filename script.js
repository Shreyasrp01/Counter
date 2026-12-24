const STORAGE_KEY = "simple_counter_value";

const countEl = document.getElementById("count");
const incrementBtn = document.getElementById("increment-btn");
const decrementBtn = document.getElementById("decrement-btn");
const resetBtn = document.getElementById("reset-btn");

/**
 * Load the saved counter value from localStorage, falling back to 0.
 * @returns {number}
 */
function loadCount() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === null) return 0;
    const parsed = Number(saved);
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

/**
 * Persist the counter value in localStorage (best-effort).
 * @param {number} value
 */
function saveCount(value) {
  try {
    localStorage.setItem(STORAGE_KEY, String(value));
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions).
  }
}

let count = loadCount();

function render() {
  countEl.textContent = String(count);
  saveCount(count);
}

function updateCount(delta) {
  count += delta;
  render();
}

function resetCount() {
  count = 0;
  render();
}

incrementBtn.addEventListener("click", () => updateCount(1));
decrementBtn.addEventListener("click", () => updateCount(-1));
resetBtn.addEventListener("click", resetCount);

document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  if (event.key === "ArrowUp" || event.key === "+" || event.key === "=") {
    event.preventDefault();
    updateCount(1);
  } else if (event.key === "ArrowDown" || event.key === "-") {
    event.preventDefault();
    updateCount(-1);
  } else if (event.key === "r" || event.key === "R") {
    resetCount();
  }
});

render();
