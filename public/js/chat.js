(() => {
  const room = document.querySelector('[data-chat-room]');
  if (!room) return;

  const chatId = room.dataset.chatId;
  const currentUserId = Number(room.dataset.currentUserId);
  const list = room.querySelector('[data-message-list]');
  const form = room.querySelector('[data-message-form]');
  const errorNotice = room.querySelector('[data-chat-error]');
  let lastMessageId = Number(room.dataset.lastMessageId) || 0;
  let polling = false;

  function scrollToLatest() {
    list.scrollTop = list.scrollHeight;
  }

  function addMessage(message) {
    const placeholder = list.querySelector('[data-empty-state]');
    if (placeholder) placeholder.remove();

    const item = document.createElement('li');
    item.className = `message ${Number(message.sender_id) === currentUserId ? 'message-self' : 'message-other'}`;
    item.dataset.messageId = String(message.id);

    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';
    const meta = document.createElement('div');
    meta.className = 'message-meta';
    const sender = document.createElement('strong');
    sender.textContent = message.sender_name;
    const time = document.createElement('time');
    time.textContent = message.created_at;
    const body = document.createElement('p');
    body.textContent = message.body;

    meta.append(sender, time);
    bubble.append(meta, body);
    item.append(bubble);
    list.append(item);
    lastMessageId = Math.max(lastMessageId, Number(message.id));
    room.dataset.lastMessageId = String(lastMessageId);
  }

  async function pollMessages() {
    if (polling) return;
    polling = true;
    try {
      const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}/messages?after=${lastMessageId}`, {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return;
      const data = await response.json();
      for (const message of data.messages) addMessage(message);
      if (typeof window.updateUnreadCount === 'function') window.updateUnreadCount(data.unreadCount);
      if (data.messages.length) scrollToLatest();
    } catch (error) {
      // Келесі сұрау қайта тексереді, хабарламалар базада сақталады.
    } finally {
      polling = false;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorNotice.hidden = true;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(new FormData(form)),
      });
      const data = await response.json();
      if (!response.ok) {
        errorNotice.textContent = data.error || 'Хабарламаны жіберу мүмкін болмады.';
        errorNotice.hidden = false;
        return;
      }
      addMessage(data.message);
      form.reset();
      scrollToLatest();
    } catch (error) {
      errorNotice.textContent = 'Байланыс уақытша қолжетімсіз. Қайталап көріңіз.';
      errorNotice.hidden = false;
    } finally {
      button.disabled = false;
    }
  });

  scrollToLatest();
  window.setInterval(pollMessages, 3000);
})();
