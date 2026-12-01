function renderStatus(res, statusCode, message) {
  const titles = {
    400: 'Қате сұрау',
    403: 'Қол жеткізу шектелген',
    404: 'Бет табылмады',
    413: 'Жіберілген дерек тым үлкен',
    500: 'Сервер қатесі',
  };
  if (res.locals.currentUser === undefined) res.locals.currentUser = null;
  return res.status(statusCode).render('errors/status', {
    pageTitle: titles[statusCode] || 'Қате',
    statusCode,
    message,
  });
}

function notFound(res) {
  return renderStatus(res, 404, 'Іздеген бетіңіз табылмады немесе жоба қазір қолжетімді емес.');
}

function forbidden(res) {
  return renderStatus(res, 403, 'Бұл бөлімге әкімші ғана кіре алады.');
}

module.exports = { renderStatus, notFound, forbidden };
