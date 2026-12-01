(() => {
  const badge = document.querySelector('[data-unread-count]');
  if (!badge) return;

  window.updateUnreadCount = (count) => {
    const value = Number(count) || 0;
    badge.textContent = String(value);
    badge.hidden = value === 0;
    badge.setAttribute('aria-label', `${value} оқылмаған хабарлама`);
  };

  async function refreshUnreadCount() {
    try {
      const response = await fetch('/api/chats/unread-count', { headers: { Accept: 'application/json' } });
      if (!response.ok) return;
      const data = await response.json();
      window.updateUnreadCount(data.count);
    } catch (error) {
      // Уақытша желі қатесі хабарламалар бетінің жұмысына кедергі келтірмейді.
    }
  }

  refreshUnreadCount();
  window.setInterval(refreshUnreadCount, 15000);
})();
