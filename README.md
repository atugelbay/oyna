# OYNA CRM

## Локальный запуск с демоданными

Нужны Node.js 22.12+ или 24, npm и запущенный Docker с Compose. Для CRM должны быть свободны порты 3000, 3001 и 5432. Команды выполняются из корня репозитория.

1. Установите зависимости и запустите PostgreSQL.

   ```sh
   npm --prefix backend ci
   npm --prefix frontend ci
   docker compose -f backend/docker-compose.yml up -d postgres
   ```

2. Когда PostgreSQL запустится, создайте отдельную базу для демо. Этот шаг выполняется один раз.

   ```sh
   docker compose -f backend/docker-compose.yml exec -T postgres createdb -U oyna oyna_demo
   ```

3. Скопируйте `backend/.env.example` в `backend/.env`. Установите в нём строку подключения к демобазе.

   ```dotenv
   DATABASE_URL="postgresql://oyna:oyna_secret@localhost:5432/oyna_demo"
   ```

4. Примените миграции и загрузите вымышленные данные. В чистой демобазе выполните обе команды заполнения по порядку.

   ```sh
   cd backend
   npx prisma generate
   npx prisma migrate deploy
   npx prisma db seed
   npm run db:seed:demo
   cd ..
   npm run dev:crm
   ```

Откройте [CRM](http://localhost:3001/login). API запускается на `http://localhost:3000/api`.

| Роль | Телефон | Пароль или код |
| --- | --- | --- |
| Владелец | +7 700 000 00 01 | `OynaDemo!2026` |
| Сотрудник | +7 700 000 00 11 | `OYNA26` |

Выберите точку **OYNA Riviera**. На ней открыта смена №41 и загружены продажи, брони, игроки, сеансы, турнир и график. Даты рассчитаны относительно дня заполнения базы по времени Алматы.
