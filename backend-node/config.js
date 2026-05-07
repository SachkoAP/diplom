// Конфигурация приложения
const path = require('path');

module.exports = {
  // Сервер
  PORT: 8000,
  HOST: '0.0.0.0',
  // Внешний URL Node.js сервера (доступный браузеру напрямую).
  // Укажите реальный адрес, например: 'http://192.168.1.10:8000'
  // или 'https://rag.aledar.website'
  // Если null — сервер попытается определить IP автоматически (может быть некорректно за прокси).
  EXTERNAL_SERVER_URL: null,
  
  // CORS - разрешаем все источники (для работы через 1С HTTP-сервис)
  CORS_ORIGINS: '*',
  
  // Ollama
  OLLAMA_BASE_URL: 'http://localhost:11434',
  DEFAULT_LLM_MODEL: 'qwen3-coder:latest',
  DEFAULT_EMBEDDING_MODEL: 'nomic-embed-text',
  
  // RAG параметры
  CHUNK_SIZE: 800,
  CHUNK_OVERLAP: 200,
  TOP_K_RESULTS: 3,
  SIMILARITY_THRESHOLD_HIGH: 0.5,
  SIMILARITY_THRESHOLD_MEDIUM: 0.6,
  CONFIDENCE_THRESHOLD: 0.7,
  
  // Ollama опции
  OLLAMA_OPTIONS: {
    temperature: 0.7,
    num_predict: 2000
  },
  
  // Системный промт
  DEFAULT_SYSTEM_PROMPT: `Ты - полезный AI-ассистент. Твоя задача - помогать пользователям, отвечая на их вопросы четко и по существу.

Правила:
1. Отвечай на русском языке
2. Будь вежливым и профессиональным
3. Если не знаешь ответа - так и скажи
4. Предоставляй точную и актуальную информацию
5. При использовании контекста из базы знаний - ссылайся на него`,
  
  // Директории
  DATA_DIR: path.join(__dirname, 'data'),
  DOCUMENTS_DIR: path.join(__dirname, 'data', 'documents'),
  FILES_DIR: path.join(__dirname, 'data', 'files'),
  CHROMA_DB_DIR: path.join(__dirname, 'data', 'chroma_db'),
  
  // Файлы
  CHATS_FILE: path.join(__dirname, 'data', 'chats.json'),
  DOCUMENTS_FILE: path.join(__dirname, 'data', 'documents', 'documents.json'),
  
  // Поддерживаемые типы файлов
  SUPPORTED_FILE_EXTENSIONS: ['.pdf', '.docx', '.txt', '.md', '.html', '.htm']
};
