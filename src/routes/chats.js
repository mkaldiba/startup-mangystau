const express = require('express');
const db = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const { notFound } = require('../utils/http-responses');

const router = express.Router();
const getChatForUser = db.prepare(`
  SELECT id, startup_id, buyer_id, seller_id
  FROM chats
  WHERE id = ? AND (buyer_id = ? OR seller_id = ?)
`);
const getProposalsForChat = db.prepare(`
  SELECT proposals.*, sender.name AS sender_name, recipient.name AS recipient_name
  FROM proposals
  JOIN users AS sender ON sender.id = proposals.sender_id
  JOIN users AS recipient ON recipient.id = proposals.recipient_id
  WHERE proposals.chat_id = ?
  ORDER BY proposals.created_at ASC, proposals.id ASC
`);
const countUnreadForUser = db.prepare(`
  SELECT COUNT(*) AS count
  FROM messages
  JOIN chats ON chats.id = messages.chat_id
  WHERE messages.sender_id <> ?
    AND messages.read_at IS NULL
    AND (chats.buyer_id = ? OR chats.seller_id = ?)
`);

function requireApiAuth(req, res, next) {
  if (!req.session?.user) return res.status(401).json({ error: 'Кіру қажет.' });
  next();
}

function getParticipantChat(req, res) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  return getChatForUser.get(id, req.session.user.id, req.session.user.id) || null;
}

router.get('/api/chats/unread-count', requireApiAuth, (req, res) => {
  const userId = req.session.user.id;
  const result = countUnreadForUser.get(userId, userId, userId);
  res.json({ count: result.count });
});

router.get('/chats', requireAuth, (req, res) => {
  const userId = req.session.user.id;
  const chats = db.prepare(`
    SELECT chats.id, chats.startup_id, startups.title AS startup_title, startups.status AS startup_status,
           CASE WHEN chats.buyer_id = @userId THEN seller.name ELSE buyer.name END AS other_name,
           (SELECT body FROM messages WHERE chat_id = chats.id ORDER BY id DESC LIMIT 1) AS last_message,
           (SELECT created_at FROM messages WHERE chat_id = chats.id ORDER BY id DESC LIMIT 1) AS last_message_at,
           SUM(CASE
             WHEN messages.id IS NOT NULL AND messages.sender_id <> @userId AND messages.read_at IS NULL THEN 1
             ELSE 0
           END) AS unread_count,
           MAX(messages.id) AS last_message_id
    FROM chats
    JOIN startups ON startups.id = chats.startup_id
    JOIN users AS buyer ON buyer.id = chats.buyer_id
    JOIN users AS seller ON seller.id = chats.seller_id
    LEFT JOIN messages ON messages.chat_id = chats.id
    WHERE chats.buyer_id = @userId OR chats.seller_id = @userId
    GROUP BY chats.id
    ORDER BY COALESCE(last_message_id, chats.id) DESC
  `).all({ userId });

  res.render('chats/index', { pageTitle: 'Хабарламалар', chats });
});

router.get('/chats/:id', requireAuth, (req, res) => {
  const chat = getParticipantChat(req, res);
  if (!chat) return notFound(res);

  const userId = req.session.user.id;
  const details = db.prepare(`
    SELECT chats.id, chats.startup_id, startups.title AS startup_title, startups.status AS startup_status,
           CASE WHEN chats.buyer_id = ? THEN seller.name ELSE buyer.name END AS other_name
    FROM chats
    JOIN startups ON startups.id = chats.startup_id
    JOIN users AS buyer ON buyer.id = chats.buyer_id
    JOIN users AS seller ON seller.id = chats.seller_id
    WHERE chats.id = ?
  `).get(userId, chat.id);

  db.prepare(`
    UPDATE messages SET read_at = CURRENT_TIMESTAMP
    WHERE chat_id = ? AND sender_id <> ? AND read_at IS NULL
  `).run(chat.id, userId);

  const messages = db.prepare(`
    SELECT messages.id, messages.sender_id, messages.body, messages.created_at,
           users.name AS sender_name
    FROM messages
    JOIN users ON users.id = messages.sender_id
    WHERE messages.chat_id = ?
    ORDER BY messages.id ASC
  `).all(chat.id);
  const proposals = getProposalsForChat.all(chat.id);

  res.render('chats/show', {
    pageTitle: details.startup_title,
    chat: details,
    messages,
    proposals,
    currentUserId: userId,
    lastMessageId: messages.at(-1)?.id || 0,
    error: req.query.error === 'invalid-message' ? 'Хабарлама бос болмауы және 5000 таңбадан аспауы керек.' : null,
    notice: req.query.purchase === 'sent'
      ? 'Сатып алу ұсынысы авторға жіберілді.'
      : req.query.investment === 'sent' ? 'Инвестициялық ұсыныс авторға жіберілді.'
        : req.query.proposal === 'updated' ? 'Ұсыныстың күйі жаңартылды.' : null,
    proposalError: req.query.proposal === 'already-updated' ? 'Ұсыныстың күйі басқа қатысушы арқылы өзгертілді.' : null,
  });
});

router.post('/startups/:id/chat', requireAuth, (req, res) => {
  const startupId = Number(req.params.id);
  if (!Number.isSafeInteger(startupId) || startupId < 1) return notFound(res);

  const startup = db.prepare(`
    SELECT id, user_id FROM startups WHERE id = ? AND status = 'approved'
  `).get(startupId);
  if (!startup) return notFound(res);
  if (startup.user_id === req.session.user.id) return res.redirect(`/startups/${startup.id}`);

  db.prepare(`
    INSERT INTO chats (startup_id, buyer_id, seller_id)
    VALUES (?, ?, ?)
    ON CONFLICT (startup_id, buyer_id, seller_id) DO NOTHING
  `).run(startup.id, req.session.user.id, startup.user_id);

  const chat = db.prepare(`
    SELECT id FROM chats WHERE startup_id = ? AND buyer_id = ? AND seller_id = ?
  `).get(startup.id, req.session.user.id, startup.user_id);

  res.redirect(`/chats/${chat.id}`);
});

router.get('/api/chats/:id/messages', requireApiAuth, (req, res) => {
  const chat = getParticipantChat(req, res);
  if (!chat) return res.status(404).json({ error: 'Диалог табылмады.' });

  const after = req.query.after === undefined ? 0 : Number(req.query.after);
  if (!Number.isSafeInteger(after) || after < 0) {
    return res.status(400).json({ error: 'Хабарлама нөмірі дұрыс емес.' });
  }

  const userId = req.session.user.id;
  const messages = db.prepare(`
    SELECT messages.id, messages.sender_id, messages.body, messages.created_at,
           users.name AS sender_name
    FROM messages
    JOIN users ON users.id = messages.sender_id
    WHERE messages.chat_id = ? AND messages.id > ?
    ORDER BY messages.id ASC
  `).all(chat.id, after);

  if (messages.length) {
    db.prepare(`
      UPDATE messages SET read_at = CURRENT_TIMESTAMP
      WHERE chat_id = ? AND sender_id <> ? AND id > ? AND id <= ? AND read_at IS NULL
    `).run(chat.id, userId, after, messages.at(-1).id);
  }

  const unread = countUnreadForUser.get(userId, userId, userId).count;
  res.json({ messages, unreadCount: unread });
});

router.post('/chats/:id/messages', requireApiAuth, (req, res) => {
  const chat = getParticipantChat(req, res);
  if (!chat) return res.status(404).json({ error: 'Диалог табылмады.' });

  const body = String(req.body.body || '').trim();
  if (body.length < 1 || body.length > 5000) {
    if (req.accepts('html')) return res.redirect(`/chats/${chat.id}?error=invalid-message`);
    return res.status(400).json({ error: 'Хабарлама 1 мен 5000 таңба аралығында болуы керек.' });
  }

  const result = db.prepare(`
    INSERT INTO messages (chat_id, sender_id, body) VALUES (?, ?, ?)
  `).run(chat.id, req.session.user.id, body);

  if (req.accepts('html')) return res.redirect(`/chats/${chat.id}`);
  const message = db.prepare(`
    SELECT messages.id, messages.sender_id, messages.body, messages.created_at,
           users.name AS sender_name
    FROM messages JOIN users ON users.id = messages.sender_id
    WHERE messages.id = ?
  `).get(result.lastInsertRowid);
  res.status(201).json({ message });
});

module.exports = router;
