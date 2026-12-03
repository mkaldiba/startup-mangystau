const express = require('express');
const db = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const { notFound } = require('../utils/http-responses');

const router = express.Router();

const findApprovedStartup = db.prepare(`
  SELECT startups.id, startups.user_id, startups.title, startups.price_kzt,
         users.name AS author_name
  FROM startups
  JOIN users ON users.id = startups.user_id
  WHERE startups.id = ? AND startups.status = 'approved'
`);

const createChatForProposal = db.prepare(`
  INSERT INTO chats (startup_id, buyer_id, seller_id)
  VALUES (?, ?, ?)
  ON CONFLICT (startup_id, buyer_id, seller_id) DO NOTHING
`);
const findProposalChat = db.prepare(`
  SELECT id FROM chats
  WHERE startup_id = ? AND buyer_id = ? AND seller_id = ?
`);
const createProposalMessage = db.prepare(`
  INSERT INTO messages (chat_id, sender_id, body) VALUES (?, ?, ?)
`);

function createOrReuseChat(startup, senderId) {
  createChatForProposal.run(startup.id, senderId, startup.user_id);
  return findProposalChat.get(startup.id, senderId, startup.user_id);
}

const submitPurchase = db.transaction((startupId, buyerId, messageText) => {
  const startup = findApprovedStartup.get(startupId);
  if (!startup || startup.user_id === buyerId) return null;

  const chat = createOrReuseChat(startup, buyerId);

  const body = `Сатып алу туралы ұсыныс: ${messageText}`;
  const message = db.prepare(`
    INSERT INTO messages (chat_id, sender_id, body) VALUES (?, ?, ?)
  `).run(chat.id, buyerId, body);

  const proposal = db.prepare(`
    INSERT INTO proposals (type, startup_id, chat_id, sender_id, recipient_id, message_id, message)
    VALUES ('purchase', ?, ?, ?, ?, ?, ?)
  `).run(startup.id, chat.id, buyerId, startup.user_id, message.lastInsertRowid, messageText);

  return { chatId: chat.id, proposalId: proposal.lastInsertRowid };
});

const submitInvestment = db.transaction((startupId, investorId, amountKzt, messageText) => {
  const startup = findApprovedStartup.get(startupId);
  if (!startup || startup.user_id === investorId) return null;

  const chat = createOrReuseChat(startup, investorId);
  const formattedAmount = new Intl.NumberFormat('kk-KZ').format(amountKzt);
  const body = `Инвестициялық ұсыныс: ${formattedAmount} ₸\n${messageText}`;
  const sentMessage = createProposalMessage.run(chat.id, investorId, body);
  const proposal = db.prepare(`
    INSERT INTO proposals (type, startup_id, chat_id, sender_id, recipient_id, message_id, amount_kzt, message)
    VALUES ('investment', ?, ?, ?, ?, ?, ?, ?)
  `).run(
    startup.id, chat.id, investorId, startup.user_id, sentMessage.lastInsertRowid, amountKzt, messageText,
  );

  return { chatId: chat.id, proposalId: proposal.lastInsertRowid };
});

const changeProposalStatus = db.transaction((proposalId, userId, requestedStatus) => {
  const proposal = db.prepare(`
    SELECT id, chat_id, sender_id, recipient_id, status
    FROM proposals
    WHERE id = ? AND (sender_id = ? OR recipient_id = ?)
  `).get(proposalId, userId, userId);
  if (!proposal) return null;

  const canUpdate = proposal.status === 'pending' && (
    (proposal.recipient_id === userId && ['accepted', 'rejected'].includes(requestedStatus))
    || (proposal.sender_id === userId && requestedStatus === 'withdrawn')
  );
  if (!canUpdate) return null;

  const result = db.prepare(`
    UPDATE proposals
    SET status = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'pending'
  `).run(requestedStatus, proposal.id);
  if (!result.changes) return { chatId: proposal.chat_id, updated: false };

  const statusMessages = {
    accepted: 'Ұсыныс қабылданды.',
    rejected: 'Ұсыныс қабылданбады.',
    withdrawn: 'Ұсыныс жіберуші арқылы кері қайтарылды.',
  };
  createProposalMessage.run(proposal.chat_id, userId, statusMessages[requestedStatus]);
  return { chatId: proposal.chat_id, updated: true };
});

function renderPurchaseForm(res, startup, message, error = null, status = 200) {
  return res.status(status).render('proposals/purchase', {
    pageTitle: 'Сатып алу ұсынысы', startup, message, error,
    formattedPrice: new Intl.NumberFormat('kk-KZ').format(startup.price_kzt),
  });
}

router.get('/startups/:id/purchase', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return notFound(res);

  const startup = findApprovedStartup.get(id);
  if (!startup || startup.user_id === req.session.user.id) return notFound(res);
  renderPurchaseForm(res, startup, 'Жоба авторына жіберетін қысқа хабарламаңызды жазыңыз.');
});

router.post('/startups/:id/purchase', requireAuth, (req, res, next) => {
  const startupId = Number(req.params.id);
  if (!Number.isSafeInteger(startupId) || startupId < 1) return notFound(res);

  const startup = findApprovedStartup.get(startupId);
  if (!startup || startup.user_id === req.session.user.id) return notFound(res);

  const message = String(req.body.message || '').trim();
  if (message.length < 1 || message.length > 2000) {
    return renderPurchaseForm(
      res,
      startup,
      message,
      'Хабарлама бос болмауы және 2000 таңбадан аспауы керек.',
      400,
    );
  }

  try {
    const result = submitPurchase.immediate(startupId, req.session.user.id, message);
    if (!result) return notFound(res);
    res.redirect(`/chats/${result.chatId}?purchase=sent`);
  } catch (error) {
    next(error);
  }
});

function getApprovedStartupForRequest(req) {
  const startupId = Number(req.params.id);
  if (!Number.isSafeInteger(startupId) || startupId < 1) return null;

  const startup = findApprovedStartup.get(startupId);
  if (!startup || startup.user_id === req.session.user.id) return null;
  return startup;
}

function renderInvestmentForm(res, startup, values, error = null, status = 200) {
  return res.status(status).render('proposals/investment', {
    pageTitle: 'Инвестиция ұсыну', startup, values, error,
  });
}

router.get('/startups/:id/investment', requireAuth, (req, res) => {
  const startup = getApprovedStartupForRequest(req);
  if (!startup) return notFound(res);
  renderInvestmentForm(res, startup, { amount_kzt: '', message: '' });
});

router.post('/startups/:id/investment', requireAuth, (req, res, next) => {
  const startup = getApprovedStartupForRequest(req);
  if (!startup) return notFound(res);

  const amountText = String(req.body.amount_kzt || '').trim();
  const amountKzt = /^\d+$/.test(amountText) ? Number(amountText) : NaN;
  const message = String(req.body.message || '').trim();
  const values = { amount_kzt: amountText, message };

  if (!Number.isSafeInteger(amountKzt) || amountKzt < 1) {
    return renderInvestmentForm(res, startup, values, 'Ұсынылатын сома бүтін сан болуы және 0 теңгеден көп болуы керек.', 400);
  }
  if (message.length < 1 || message.length > 2000) {
    return renderInvestmentForm(res, startup, values, 'Хабарлама бос болмауы және 2000 таңбадан аспауы керек.', 400);
  }

  try {
    const result = submitInvestment.immediate(startup.id, req.session.user.id, amountKzt, message);
    if (!result) return notFound(res);
    res.redirect(`/chats/${result.chatId}?investment=sent`);
  } catch (error) {
    next(error);
  }
});

router.get('/proposals', requireAuth, (req, res) => {
  const userId = req.session.user.id;
  const proposals = db.prepare(`
    SELECT proposals.*, startups.title AS startup_title,
           CASE WHEN proposals.sender_id = @userId THEN recipients.name ELSE senders.name END AS other_name
    FROM proposals
    JOIN startups ON startups.id = proposals.startup_id
    JOIN users AS senders ON senders.id = proposals.sender_id
    JOIN users AS recipients ON recipients.id = proposals.recipient_id
    WHERE proposals.sender_id = @userId OR proposals.recipient_id = @userId
    ORDER BY proposals.created_at DESC, proposals.id DESC
  `).all({ userId });

  res.render('proposals/index', { pageTitle: 'Менің ұсыныстарым', proposals, currentUserId: userId });
});

router.post('/proposals/:id/status', requireAuth, (req, res, next) => {
  const proposalId = Number(req.params.id);
  if (!Number.isSafeInteger(proposalId) || proposalId < 1) return notFound(res);

  const requestedStatus = String(req.body.status || '');
  try {
    const result = changeProposalStatus.immediate(proposalId, req.session.user.id, requestedStatus);
    if (!result) return notFound(res);
    res.redirect(`/chats/${result.chatId}?proposal=${result.updated ? 'updated' : 'already-updated'}`);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
