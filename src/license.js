/* eslint-disable no-unused-vars */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const form = $('license-form');
  const input = $('license-code');
  const submit = $('license-submit');
  const error = $('license-error');
  const status = $('license-status');
  const title = $('license-title');

  function setError(msg) {
    error.textContent = msg || '';
  }

  function setBusy(busy) {
    submit.disabled = busy || input.value.length !== 6;
    submit.textContent = busy ? 'Проверяем…' : 'Проверить';
  }

  function validate() {
    const digits = input.value.replace(/\D/g, '').slice(0, 6);
    if (digits !== input.value) input.value = digits;
    setBusy(false);
    if (digits.length === 6) setError('');
  }

  input.addEventListener('input', validate);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (input.value.length === 6) form.requestSubmit();
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (input.value.length !== 6) return;
    setError('');
    setBusy(true);
    try {
      const res = await window.api.licenseVerify(input.value.trim());
      if (res && res.ok) {
        title.textContent = 'Лицензия активирована';
        status.textContent = 'Открываем приложение…';
        setTimeout(() => { window.api.navigate('app'); }, 900);
        return;
      }
      setError(res && res.message ? res.message : 'Неверный код.');
      setBusy(false);
    } catch (err) {
      setError('Ошибка при проверке лицензии. Попробуйте ещё раз.');
      setBusy(false);
    }
  });

  // внешних ссылок: открываем в браузере
  document.addEventListener('click', (e) => {
    const anchor = e.target.closest('a[href]');
    if (!anchor) return;
    const url = anchor.getAttribute('href');
    if (!url) return;
    if (/^(https:|mailto:|tel:)/i.test(url)) {
      e.preventDefault();
      window.api.openExternal(url);
    }
  });

  window.addEventListener('DOMContentLoaded', () => input.focus());
  input.focus();
})();
