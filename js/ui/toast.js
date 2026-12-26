/**
 * Non-blocking Toast Notification Stack & Accessible Custom Confirm Dialog.
 * Completely eliminates blocking browser `alert()`, `confirm()`, and `prompt()`.
 */
import { icon } from '../icons.js';
import { escapeHtml } from '../security.js';

let toastCounter = 0;

/**
 * Show an animated, non-blocking toast notification.
 * @param {string} message
 * @param {'info'|'success'|'warning'|'error'} [type='info']
 * @param {number} [durationMs=3200]
 */
export function showToast(message, type = 'info', durationMs = 3200) {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const id = `toast-${++toastCounter}`;
  const iconName =
    type === 'success'
      ? 'check-circle'
      : type === 'error'
        ? 'alert-triangle'
        : type === 'warning'
          ? 'shield-alert'
          : 'info';

  const el = document.createElement('div');
  el.id = id;
  el.className = `toast toast--${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `
    <span class="toast__icon">${icon(iconName, 'icon icon--sm')}</span>
    <span class="toast__msg">${escapeHtml(message)}</span>
    <button type="button" class="toast__close" aria-label="Dismiss notification">
      ${icon('x', 'icon icon--xs')}
    </button>
  `;

  const dismiss = () => {
    if (!el.isConnected) return;
    el.classList.add('toast--leaving');
    setTimeout(() => el.remove(), 180);
  };

  el.querySelector('.toast__close')?.addEventListener('click', dismiss);
  container.appendChild(el);

  if (durationMs > 0) {
    setTimeout(dismiss, durationMs);
  }
}

let activeConfirmResolver = null;

/**
 * Accessible custom confirmation dialog (Promise<boolean>).
 * @param {{ title: string, message: string, confirmLabel?: string, cancelLabel?: string, danger?: boolean }} opts
 * @returns {Promise<boolean>}
 */
export function confirmDialog({
  title = 'Confirm Action',
  message = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
}) {
  const modal = document.getElementById('confirmModal');
  if (!modal) {
    return Promise.resolve(false);
  }

  // Cancel any prior pending dialog cleanly
  if (activeConfirmResolver) {
    activeConfirmResolver(false);
    activeConfirmResolver = null;
  }

  const titleEl = document.getElementById('confirmModalTitle');
  const msgEl = document.getElementById('confirmModalMessage');
  const okBtn = document.getElementById('confirmModalOkBtn');
  const cancelBtn = document.getElementById('confirmModalCancelBtn');
  const closeBtn = document.getElementById('confirmModalCloseBtn');

  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = message;
  if (okBtn) {
    okBtn.textContent = confirmLabel;
    okBtn.className = danger ? 'btn btn--danger' : 'btn btn--primary';
  }
  if (cancelBtn) cancelBtn.textContent = cancelLabel;

  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');

  return new Promise((resolve) => {
    const finish = (result) => {
      modal.classList.add('hidden');
      modal.setAttribute('aria-hidden', 'true');
      cleanup();
      activeConfirmResolver = null;
      resolve(result);
    };

    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onBackdrop = (e) => {
      if (e.target === modal) finish(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    };

    const cleanup = () => {
      okBtn?.removeEventListener('click', onOk);
      cancelBtn?.removeEventListener('click', onCancel);
      closeBtn?.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey, true);
    };

    activeConfirmResolver = finish;
    okBtn?.addEventListener('click', onOk);
    cancelBtn?.addEventListener('click', onCancel);
    closeBtn?.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey, true);

    setTimeout(() => (danger ? cancelBtn : okBtn)?.focus(), 30);
  });
}
