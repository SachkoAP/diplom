// Сервис для работы с файловым хранилищем
const fs = require('fs').promises;
const path = require('path');

class StorageService {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.usersDir = path.join(dataDir, 'users');
    this.requestsDir = path.join(dataDir, 'requests');
    this.sessionsFile = path.join(dataDir, 'sessions.json');
  }

  // Генератор UUID в формате 1С (32 символа с дефисами)
  generateUUID() {
    const hex = () => Math.floor(Math.random() * 16).toString(16);
    const segment = (length) => Array.from({ length }, hex).join('');
    
    return `${segment(8)}-${segment(4)}-${segment(4)}-${segment(4)}-${segment(12)}`;
  }

  // Инициализация директорий
  async init() {
    try {
      await fs.mkdir(this.dataDir, { recursive: true });
      await fs.mkdir(this.usersDir, { recursive: true });
      await fs.mkdir(this.requestsDir, { recursive: true });
      
      // Создаем файл сессий если его нет
      try {
        await fs.access(this.sessionsFile);
      } catch {
        await this.saveSessions({ sessions: [] });
      }
      
      console.log('✅ Storage directories initialized');
    } catch (error) {
      console.error('❌ Error initializing storage:', error);
    }
  }

  // === ПОЛЬЗОВАТЕЛИ ===

  async getOrCreateUser() {
    try {
      const files = await fs.readdir(this.usersDir);
      const userFiles = files.filter(f => f.startsWith('user-') && f.endsWith('.json'));
      
      if (userFiles.length > 0) {
        // Возвращаем существующего пользователя
        const userFile = path.join(this.usersDir, userFiles[0]);
        const data = await fs.readFile(userFile, 'utf-8');
        return JSON.parse(data);
      }
      
      // Создаем нового пользователя
      const userId = this.generateUUID();
      const user = {
        id: userId,
        created_at: Date.now(),
        active_session_id: null,
        requests_count: 0
      };
      
      await this.saveUser(user);
      console.log('✅ New user created:', userId);
      return user;
    } catch (error) {
      console.error('❌ Error getting/creating user:', error);
      throw error;
    }
  }

  async saveUser(user) {
    const userFile = path.join(this.usersDir, `user-${user.id}.json`);
    await fs.writeFile(userFile, JSON.stringify(user, null, 2));
  }

  async getUserById(userId) {
    const userFile = path.join(this.usersDir, `user-${userId}.json`);
    const data = await fs.readFile(userFile, 'utf-8');
    return JSON.parse(data);
  }

  // === СЕССИИ ===

  async loadSessions() {
    try {
      const data = await fs.readFile(this.sessionsFile, 'utf-8');
      return JSON.parse(data);
    } catch {
      return { sessions: [] };
    }
  }

  async saveSessions(data) {
    await fs.writeFile(this.sessionsFile, JSON.stringify(data, null, 2));
  }

  async checkSession(userId, sessionId, type = 'client') {
    const data = await this.loadSessions();
    const existingSession = data.sessions.find(s => 
      s.user_id === userId && s.type === type && s.session_id !== sessionId
    );
    
    if (existingSession) {
      // Есть другая активная сессия
      return {
        allowed: false,
        existingSessionId: existingSession.session_id,
        message: 'Существует активная сессия. Она будет завершена.'
      };
    }
    
    // Добавляем или обновляем текущую сессию
    data.sessions = data.sessions.filter(s => 
      !(s.user_id === userId && s.type === type)
    );
    
    data.sessions.push({
      session_id: sessionId,
      user_id: userId,
      type: type,
      created_at: Date.now(),
      last_activity: Date.now()
    });
    
    await this.saveSessions(data);
    
    return { allowed: true };
  }

  async updateSessionActivity(sessionId) {
    const data = await this.loadSessions();
    const session = data.sessions.find(s => s.session_id === sessionId);
    
    if (session) {
      session.last_activity = Date.now();
      await this.saveSessions(data);
    }
  }

  async closeSession(sessionId) {
    const data = await this.loadSessions();
    data.sessions = data.sessions.filter(s => s.session_id !== sessionId);
    await this.saveSessions(data);
  }

  // === ЗАПРОСЫ ===

  async saveRequest(userId, request) {
    try {
      // Создаем директорию пользователя если её нет
      const userRequestsDir = path.join(this.requestsDir, userId);
      await fs.mkdir(userRequestsDir, { recursive: true });
      
      // Сохраняем запрос
      const requestFile = path.join(userRequestsDir, `${request.id}.json`);
      await fs.writeFile(requestFile, JSON.stringify(request, null, 2));
      
      console.log(`✅ Request saved: ${request.id}`);
    } catch (error) {
      console.error('❌ Error saving request:', error);
    }
  }

  async loadRequest(userId, requestId) {
    const requestFile = path.join(this.requestsDir, userId, `${requestId}.json`);
    const data = await fs.readFile(requestFile, 'utf-8');
    return JSON.parse(data);
  }

  async loadAllRequests(userId) {
    try {
      const userRequestsDir = path.join(this.requestsDir, userId);
      
      try {
        await fs.access(userRequestsDir);
      } catch {
        return [];
      }
      
      const files = await fs.readdir(userRequestsDir);
      const jsonFiles = files.filter(f => f.endsWith('.json'));
      
      const requests = [];
      for (const file of jsonFiles) {
        const filePath = path.join(userRequestsDir, file);
        const data = await fs.readFile(filePath, 'utf-8');
        requests.push(JSON.parse(data));
      }
      
      return requests;
    } catch (error) {
      console.error('❌ Error loading requests:', error);
      return [];
    }
  }

  async deleteRequest(userId, requestId) {
    try {
      const requestFile = path.join(this.requestsDir, userId, `${requestId}.json`);
      await fs.unlink(requestFile);
      console.log(`✅ Request deleted: ${requestId}`);
    } catch (error) {
      console.error('❌ Error deleting request:', error);
    }
  }

  // === НАСТРОЙКИ ===

  async loadSettings() {
    try {
      const settingsFile = path.join(this.dataDir, 'settings.json');
      const data = await fs.readFile(settingsFile, 'utf-8');
      return JSON.parse(data);
    } catch {
      return null; // Настройки не найдены
    }
  }

  async saveSettings(settings) {
    try {
      const settingsFile = path.join(this.dataDir, 'settings.json');
      await fs.writeFile(settingsFile, JSON.stringify(settings, null, 2));
      console.log('✅ Settings saved');
    } catch (error) {
      console.error('❌ Error saving settings:', error);
    }
  }

  // === СТАТИСТИКА ===

  async getStats(userId) {
    const requests = await this.loadAllRequests(userId);
    const totalMessages = requests.reduce((sum, req) => 
      sum + (req.messages ? req.messages.length : 0), 0
    );
    
    return {
      total_requests: requests.length,
      total_messages: totalMessages
    };
  }

  // === ДОКУМЕНТЫ ===
  
  async loadDocuments() {
    try {
      const docsPath = path.join(this.dataDir, 'documents.json');
      const data = await fs.readFile(docsPath, 'utf-8');
      return JSON.parse(data);
    } catch (error) {
      return [];
    }
  }

  async saveDocuments(documents) {
    const docsPath = path.join(this.dataDir, 'documents.json');
    const docsArray = Array.from(documents.values());
    await fs.writeFile(docsPath, JSON.stringify(docsArray, null, 2));
  }
}

module.exports = StorageService;
