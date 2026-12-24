const STORAGE_KEY = "simple_counter_state_v1";
const LEGACY_STORAGE_KEY = "simple_counter_value";
const MAX_UNDO_HISTORY = 50;
const CONFIRM_TIMEOUT_MS = 3000;

const countEl = document.getElementById("count");
const incrementBtn = document.getElementById("increment-btn");
const decrementBtn = document.getElementById("decrement-btn");
const undoBtn = document.getElementById("undo-btn");
const resetBtn = document.getElementById("reset-btn");

const soundBtn = document.getElementById("sound-btn");
const vibrateBtn = document.getElementById("vibrate-btn");
const themeBtn = document.getElementById("theme-btn");

const counterSelect = document.getElementById("counter-select");
const addCounterBtn = document.getElementById("add-counter-btn");
const renameCounterBtn = document.getElementById("rename-counter-btn");
const deleteCounterBtn = document.getElementById("delete-counter-btn");
const nameForm = document.getElementById("name-form");
const nameInput = document.getElementById("name-input");
const nameCancelBtn = document.getElementById("name-cancel-btn");

const stepPresetBtns = Array.from(document.querySelectorAll(".step-preset"));
const customStepInput = document.getElementById("custom-step-input");
const goalInput = document.getElementById("goal-input");
const clearGoalBtn = document.getElementById("clear-goal-btn");
const goalProgressWrap = document.getElementById("goal-progress-wrap");
const goalStatusEl = document.getElementById("goal-status");
const goalPercentEl = document.getElementById("goal-percent");
const progressTrackEl = goalProgressWrap.querySelector(".progress-track");
const progressFillEl = document.getElementById("progress-fill");

let audioCtx = null;
let nameFormMode = null; // "add" | "rename" | null
let resetConfirmTimer = null;
let deleteConfirmTimer = null;

function createCounter(name, count = 0) {
  return {
    id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    count,
    step: 1,
    goal: null,
  };
}

function getSystemTheme() {
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function loadLegacyCount() {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw === null) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

function loadState() {
  const defaultCounter = createCounter("Main Counter", loadLegacyCount());
  const fallback = {
    counters: [defaultCounter],
    activeId: defaultCounter.id,
    soundEnabled: true,
    vibrateEnabled: true,
    theme: getSystemTheme(),
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.counters) || parsed.counters.length === 0) {
      return fallback;
    }

    const counters = parsed.counters
      .filter((c) => c && typeof c.id === "string")
      .map((c) => ({
        id: c.id,
        name: typeof c.name === "string" && c.name.trim() ? c.name.trim() : "Counter",
        count: Number.isFinite(Number(c.count)) ? Number(c.count) : 0,
        step: Number.isFinite(Number(c.step)) && Number(c.step) >= 1 ? Math.floor(Number(c.step)) : 1,
        goal: Number.isFinite(Number(c.goal)) && Number(c.goal) >= 1 ? Math.floor(Number(c.goal)) : null,
      }));

    if (counters.length === 0) return fallback;

    const activeExists = counters.some((c) => c.id === parsed.activeId);
    return {
      counters,
      activeId: activeExists ? parsed.activeId : counters[0].id,
      soundEnabled: typeof parsed.soundEnabled === "boolean" ? parsed.soundEnabled : true,
      vibrateEnabled: typeof parsed.vibrateEnabled === "boolean" ? parsed.vibrateEnabled : true,
      theme: parsed.theme === "dark" || parsed.theme === "light" ? parsed.theme : getSystemTheme(),
    };
  } catch {
    return fallback;
  }
}

let state = loadState();
const undoStacks = new Map();

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions).
  }
}

function getActiveCounter() {
  return state.counters.find((c) => c.id === state.activeId) || state.counters[0];
}

function getUndoStack(counterId) {
  if (!undoStacks.has(counterId)) {
    undoStacks.set(counterId, []);
  }
  return undoStacks.get(counterId);
}

function playFeedback(type) {
  if (state.vibrateEnabled && typeof navigator.vibrate === "function") {
    navigator.vibrate(type === "goal" ? [25, 45, 25] : 15);
  }

  if (!state.soundEnabled) return;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;

  try {
    if (!audioCtx) {
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type === "goal" ? "triangle" : "sine";

    if (type === "up") {
      osc.frequency.setValueAtTime(520, now);
    } else if (type === "down") {
      osc.frequency.setValueAtTime(340, now);
    } else if (type === "goal") {
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(880, now + 0.07);
    } else {
      osc.frequency.setValueAtTime(260, now);
    }

    const duration = type === "goal" ? 0.18 : 0.06;
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  } catch {
    // Ignore audio errors on restricted devices.
  }
}

function clearResetConfirm() {
  if (resetConfirmTimer) {
    clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
  }
  resetBtn.classList.remove("confirming");
  resetBtn.textContent = "Reset";
}

function clearDeleteConfirm() {
  if (deleteConfirmTimer) {
    clearTimeout(deleteConfirmTimer);
    deleteConfirmTimer = null;
  }
  deleteCounterBtn.classList.remove("confirming");
  deleteCounterBtn.textContent = "Delete";
}

function pushUndoSnapshot(counter) {
  const stack = getUndoStack(counter.id);
  stack.push(counter.count);
  if (stack.length > MAX_UNDO_HISTORY) {
    stack.shift();
  }
}

function applyCountChange(delta) {
  const counter = getActiveCounter();
  const prevCount = counter.count;
  pushUndoSnapshot(counter);
  counter.count += delta;
  clearResetConfirm();

  const reachedGoalNow =
    counter.goal !== null && prevCount < counter.goal && counter.count >= counter.goal;

  if (reachedGoalNow) {
    playFeedback("goal");
  } else {
    playFeedback(delta >= 0 ? "up" : "down");
  }

  render();
}

function handleUndo() {
  const counter = getActiveCounter();
  const stack = getUndoStack(counter.id);
  if (stack.length === 0) return;

  counter.count = stack.pop();
  clearResetConfirm();
  playFeedback("neutral");
  render();
}

function handleReset() {
  const counter = getActiveCounter();
  if (counter.count === 0) return;

  if (!resetBtn.classList.contains("confirming")) {
    resetBtn.classList.add("confirming");
    resetBtn.textContent = "Tap again";
    resetConfirmTimer = setTimeout(clearResetConfirm, CONFIRM_TIMEOUT_MS);
    return;
  }

  clearResetConfirm();
  pushUndoSnapshot(counter);
  counter.count = 0;
  playFeedback("neutral");
  render();
}

function openNameForm(mode) {
  nameFormMode = mode;
  nameInput.value = mode === "rename" ? getActiveCounter().name : "";
  nameForm.hidden = false;
  nameInput.focus();
  nameInput.select();
}

function closeNameForm() {
  nameFormMode = null;
  nameForm.hidden = true;
  nameInput.value = "";
}

function handleDeleteCounter() {
  if (state.counters.length <= 1) return;

  const counter = getActiveCounter();
  if (counter.count !== 0 && !deleteCounterBtn.classList.contains("confirming")) {
    deleteCounterBtn.classList.add("confirming");
    deleteCounterBtn.textContent = "Confirm?";
    deleteConfirmTimer = setTimeout(clearDeleteConfirm, CONFIRM_TIMEOUT_MS);
    return;
  }

  clearDeleteConfirm();
  clearResetConfirm();
  undoStacks.delete(counter.id);
  state.counters = state.counters.filter((c) => c.id !== counter.id);
  state.activeId = state.counters[0].id;
  closeNameForm();
  render();
}

function setStep(value) {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed) || parsed < 1) return;
  getActiveCounter().step = parsed;
  render();
}

function setGoal(value) {
  const counter = getActiveCounter();
  if (value === "" || value === null) {
    counter.goal = null;
    render();
    return;
  }

  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed) || parsed < 1) return;
  counter.goal = parsed;
  render();
}

function renderThemeAndToggles() {
  document.documentElement.setAttribute("data-theme", state.theme);
  themeBtn.textContent = state.theme === "dark" ? "Light Mode" : "Dark Mode";

  soundBtn.setAttribute("aria-pressed", String(state.soundEnabled));
  soundBtn.textContent = state.soundEnabled ? "Sound: On" : "Sound: Off";

  vibrateBtn.setAttribute("aria-pressed", String(state.vibrateEnabled));
  vibrateBtn.textContent = state.vibrateEnabled ? "Vibrate: On" : "Vibrate: Off";
}

function renderCounterSelector(activeCounter) {
  counterSelect.innerHTML = "";
  for (const counter of state.counters) {
    const option = document.createElement("option");
    option.value = counter.id;
    option.textContent = `${counter.name} (${counter.count})`;
    counterSelect.appendChild(option);
  }
  counterSelect.value = activeCounter.id;
  deleteCounterBtn.disabled = state.counters.length <= 1;
}

function renderGoal(activeCounter) {
  const hasGoal = activeCounter.goal !== null && activeCounter.goal > 0;
  if (document.activeElement !== goalInput) {
    goalInput.value = hasGoal ? String(activeCounter.goal) : "";
  }
  clearGoalBtn.hidden = !hasGoal;
  goalProgressWrap.hidden = !hasGoal;

  if (!hasGoal) {
    countEl.classList.remove("goal-reached");
    goalProgressWrap.classList.remove("goal-reached");
    return;
  }

  const rawPercent = Math.round((activeCounter.count / activeCounter.goal) * 100);
  const clampedPercent = Math.min(100, Math.max(0, rawPercent));
  const reached = activeCounter.count >= activeCounter.goal;

  countEl.classList.toggle("goal-reached", reached);
  goalProgressWrap.classList.toggle("goal-reached", reached);

  goalStatusEl.textContent = reached
    ? `Goal reached! (${activeCounter.count} / ${activeCounter.goal})`
    : `${activeCounter.count} / ${activeCounter.goal}`;
  goalPercentEl.textContent = `${Math.max(0, rawPercent)}%`;
  progressFillEl.style.width = `${clampedPercent}%`;
  progressTrackEl.setAttribute("aria-valuenow", String(clampedPercent));
}

function renderStep(activeCounter) {
  for (const btn of stepPresetBtns) {
    const preset = Number(btn.dataset.step);
    btn.classList.toggle("active", preset === activeCounter.step);
  }
  if (document.activeElement !== customStepInput) {
    customStepInput.value = String(activeCounter.step);
  }
  incrementBtn.textContent = activeCounter.step === 1 ? "+" : `+${activeCounter.step}`;
  decrementBtn.textContent = activeCounter.step === 1 ? "\u2212" : `\u2212${activeCounter.step}`;
}

function render() {
  const activeCounter = getActiveCounter();
  renderThemeAndToggles();
  renderCounterSelector(activeCounter);
  countEl.textContent = String(activeCounter.count);
  renderGoal(activeCounter);
  renderStep(activeCounter);

  const stack = getUndoStack(activeCounter.id);
  undoBtn.disabled = stack.length === 0;
  resetBtn.disabled = activeCounter.count === 0;
  if (activeCounter.count === 0) {
    clearResetConfirm();
  }

  saveState();
}

incrementBtn.addEventListener("click", () => applyCountChange(getActiveCounter().step));
decrementBtn.addEventListener("click", () => applyCountChange(-getActiveCounter().step));
undoBtn.addEventListener("click", handleUndo);
resetBtn.addEventListener("click", handleReset);

soundBtn.addEventListener("click", () => {
  state.soundEnabled = !state.soundEnabled;
  render();
});

vibrateBtn.addEventListener("click", () => {
  state.vibrateEnabled = !state.vibrateEnabled;
  if (state.vibrateEnabled && typeof navigator.vibrate === "function") {
    navigator.vibrate(15);
  }
  render();
});

themeBtn.addEventListener("click", () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  render();
});

counterSelect.addEventListener("change", () => {
  state.activeId = counterSelect.value;
  clearResetConfirm();
  clearDeleteConfirm();
  closeNameForm();
  render();
});

addCounterBtn.addEventListener("click", () => openNameForm("add"));
renameCounterBtn.addEventListener("click", () => openNameForm("rename"));
deleteCounterBtn.addEventListener("click", handleDeleteCounter);
nameCancelBtn.addEventListener("click", closeNameForm);

nameForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const trimmed = nameInput.value.trim();
  if (!trimmed) return;

  if (nameFormMode === "add") {
    const newCounter = createCounter(trimmed, 0);
    state.counters.push(newCounter);
    state.activeId = newCounter.id;
    clearResetConfirm();
    clearDeleteConfirm();
  } else if (nameFormMode === "rename") {
    getActiveCounter().name = trimmed;
  }

  closeNameForm();
  render();
});

for (const btn of stepPresetBtns) {
  btn.addEventListener("click", () => setStep(btn.dataset.step));
}

customStepInput.addEventListener("input", () => {
  const parsed = Math.floor(Number(customStepInput.value));
  if (Number.isFinite(parsed) && parsed >= 1) {
    setStep(parsed);
  }
});

customStepInput.addEventListener("change", () => {
  if (customStepInput.value.trim() === "" || Number(customStepInput.value) < 1) {
    customStepInput.value = String(getActiveCounter().step);
    return;
  }
  setStep(customStepInput.value);
});

goalInput.addEventListener("input", () => {
  const raw = goalInput.value.trim();
  if (raw === "") {
    setGoal("");
  } else if (Number(raw) >= 1) {
    setGoal(raw);
  }
});

clearGoalBtn.addEventListener("click", () => setGoal(""));

document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.altKey) return;

  const target = event.target;
  const isTyping =
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");

  if (isTyping) {
    if (event.key === "Escape" && !nameForm.hidden) {
      closeNameForm();
    }
    return;
  }

  if (event.ctrlKey && (event.key === "z" || event.key === "Z")) {
    event.preventDefault();
    handleUndo();
    return;
  }

  if (event.ctrlKey) return;

  if (event.key === "ArrowUp" || event.key === "+" || event.key === "=") {
    event.preventDefault();
    applyCountChange(getActiveCounter().step);
  } else if (event.key === "ArrowDown" || event.key === "-") {
    event.preventDefault();
    applyCountChange(-getActiveCounter().step);
  } else if (event.key === "z" || event.key === "Z") {
    handleUndo();
  } else if (event.key === "r" || event.key === "R") {
    handleReset();
  }
});

render();
