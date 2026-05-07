# RAG Консультант - Node.js Backend

## 🚀 Полностью асинхронный backend на Node.js + Express

### Почему Node.js?
- ✅ **Нативная асинхронность** - не зависает при индексации
- ✅ **Официальная библиотека Ollama** - изначально Promise-based
- ✅ **Фоновая индексация** - документы индексируются не блокируя API
- ✅ **Event-driven архитектура** - идеально для RAG приложений

### Установка

1. **Установить зависимости:**
```bash
cd backend-node
npm install
```

2. **Убедиться что Ollama запущен:**
```bash
# Ollama должен быть доступен на localhost:11434
```

3. **Запустить сервер:**
```bash
npm start
```

Или для разработки с автоперезагрузкой:
```bash
npm run dev
```

### Использование

- **Клиент:** http://localhost:8000
- **Админка:** http://localhost:8000/admin

### Особенности

#### Асинхронная индексация
```javascript
// Документ сохраняется МГНОВЕННО
res.json(doc);

// Индексация идет В ФОНЕ
setImmediate(async () => {
  // Создание эмбеддингов не блокирует сервер!
  await ollamaService.createEmbedding(chunk);
});
```

#### Умная маршрутизация RAG
- Высокая релевантность (>0.85) → RAG с контекстом
- Низкая релевантность → прямой ответ LLM
- Векторный поиск через cosine similarity

### Структура

```
backend-node/
├── server.js              # Главный сервер Express
├── config.js              # Конфигурация
├── package.json           # Зависимости
├── services/
│   ├── ollamaService.js   # Асинхронная работа с Ollama
│   └── vectorDbService.js # In-memory векторный поиск
└── README.md
```

### API Endpoints

#### Client
- `POST /api/chat/message` - Отправка сообщения
- `GET /api/chat/sessions` - Список сессий
- `GET /api/chat/history/:id` - История сессии
- `DELETE /api/chat/session/:id` - Удаление сессии

#### Admin
- `GET/PUT /api/admin/settings` - Настройки
- `GET /api/admin/models` - Список моделей Ollama
- `POST /api/admin/documents` - Создание документа (асинхронно!)
- `GET /api/admin/documents` - Список документов
- `DELETE /api/admin/documents/:id` - Удаление документа
- `GET /api/admin/stats` - Статистика

### Требования

- Node.js >= 16
- Ollama (запущен на localhost:11434)
- ~100MB RAM для in-memory векторной БД

### Отличия от Python версии

| Характеристика | Python + FastAPI | Node.js + Express |
|---------------|------------------|-------------------|
| Асинхронность | Через asyncio.to_thread() | Нативная |
| Зависание | Может зависать | Не зависает |
| Ollama клиент | Синхронный | Асинхронный |
| Индексация | Блокирует | Фоновая |
| Простота | Сложнее | Проще |

### Производительность

- ⚡ **Мгновенный ответ** при создании документа
- ⚡ **Параллельная обработка** запросов
- ⚡ **Не блокирует** event loop
