/**
 * Discreet Integrated Study Focus Timer (Pomodoro) with Offline Web Audio Chime.
 */
import { showToast } from './toast.js';

let durationSec = 25 * 60;
let remainingSec = 25 * 60;
let running = false;
let intervalId = null;

function formatTimer(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5 soft triad
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.7);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.75);
    });
  } catch {
    // Ignore audio context restrictions
  }
}

function renderTimerDom() {
  const pill = document.getElementById('focusTimerBtn');
  const pillText = document.getElementById('timerPillText');
  const big = document.getElementById('timerDisplayBig');
  const startBtn = document.getElementById('timerStartPauseBtn');
  const formatted = formatTimer(remainingSec);

  if (pillText) pillText.textContent = formatted;
  if (big) big.textContent = formatted;
  if (pill) pill.classList.toggle('is-running', running);
  if (startBtn) startBtn.textContent = running ? 'Pause' : (remainingSec < durationSec ? 'Resume' : 'Start');
}

export function setTimerPreset(minutes) {
  const mins = Math.max(1, Math.min(120, Number(minutes) || 25));
  stopTimerInterval();
  durationSec = mins * 60;
  remainingSec = durationSec;
  const label = document.getElementById('timerModeLabel');
  if (label) label.textContent = mins <= 10 ? 'Break Interval' : (mins >= 45 ? 'Deep Focus' : 'Focus Session');

  document.querySelectorAll('[data-timer-preset]').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.getAttribute('data-timer-preset')) === mins);
  });
  renderTimerDom();
}

function stopTimerInterval() {
  running = false;
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

export function toggleTimerStartPause() {
  if (running) {
    stopTimerInterval();
    renderTimerDom();
    return;
  }
  if (remainingSec <= 0) remainingSec = durationSec;
  running = true;
  renderTimerDom();

  intervalId = setInterval(() => {
    remainingSec = Math.max(0, remainingSec - 1);
    renderTimerDom();
    if (remainingSec === 0) {
      stopTimerInterval();
      playGentleChime();
      showToast('Focus session complete', 'success', 5000);
      renderTimerDom();
    }
  }, 1000);
}

export function resetFocusTimer() {
  stopTimerInterval();
  remainingSec = durationSec;
  renderTimerDom();
}

export function toggleTimerPopover(forceState) {
  const pop = document.getElementById('timerPopover');
  if (!pop) return;
  const shouldOpen = typeof forceState === 'boolean' ? forceState : pop.classList.contains('hidden');
  pop.classList.toggle('hidden', !shouldOpen);
}
