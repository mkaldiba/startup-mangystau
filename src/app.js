const express = require('express');
const session = require('express-session');
const path = require('path');
const authRoutes = require('./routes/auth');
const profileRoutes = require('./routes/profile');
const startupRoutes = require('./routes/startups');
const adminRoutes = require('./routes/admin');
const chatRoutes = require('./routes/chats');
const marketplaceRoutes = require('./routes/marketplace');
const proposalRoutes = require('./routes/proposals');
const { refreshSessionUser } = require('./middleware/auth');
const { renderStatus, notFound } = require('./utils/http-responses');

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32 || process.env.SESSION_SECRET.includes('replace-this')) {
  throw new Error('SESSION_SECRET не задан. Создайте .env на основе .env.example и укажите секрет длиной от 32 символов.');
}

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

app.use(express.urlencoded({ extended: false, limit: '32kb', parameterLimit: 20 }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  },
}));

app.use(refreshSessionUser);

app.use(authRoutes);
app.use(profileRoutes);
app.use(startupRoutes);
app.use(adminRoutes);
app.use(chatRoutes);
app.use(proposalRoutes);
app.use(marketplaceRoutes);

app.use((req, res) => {
  notFound(res);
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large') {
    return renderStatus(res, 413, 'Жіберілген деректер тым үлкен. Өрістердің көлемін азайтып, қайта көріңіз.');
  }
  if (err.status === 400 || err.type === 'entity.parse.failed') {
    return renderStatus(res, 400, 'Жіберілген деректерді оқу мүмкін болмады. Қайта тексеріп көріңіз.');
  }
  console.error(err);
  renderStatus(res, 500, 'Серверде қате пайда болды. Кейінірек қайталап көріңіз.');
});

module.exports = app;
