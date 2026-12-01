require('dotenv').config();

require('./src/db/database');
const app = require('./src/app');

const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
  console.log(`Сервер запущен: http://localhost:${port}`);
});
