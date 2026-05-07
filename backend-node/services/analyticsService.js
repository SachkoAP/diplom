/**
 * Сервис аналитики и накопления статистики качества
 * Собирает и агрегирует данные о работе системы
 */

const fs = require('fs').promises;
const path = require('path');

class AnalyticsService {
  constructor(dataDir) {
    this.statsFile = path.join(dataDir, 'quality_stats.json');
    this.stats = null;
  }

  /**
   * Инициализация - загрузка существующей статистики
   */
  async init() {
    try {
      const data = await fs.readFile(this.statsFile, 'utf-8');
      this.stats = JSON.parse(data);
      console.log('✅ Статистика качества загружена');
    } catch (error) {
      // Файл не существует - создаём начальную структуру
      this.stats = this.createInitialStats();
      await this.saveStats();
      console.log('✅ Создана новая статистика качества');
    }
  }

  /**
   * Создание начальной структуры статистики
   */
  createInitialStats() {
    return {
      overall: {
        total_messages: 0,
        positive_ratings: 0,
        negative_ratings: 0,
        no_rating: 0,
        
        avg_similarity_score: 0,
        avg_database_quality: 0,
        avg_model_quality: 0,
        avg_overall_quality: 0,
        
        user_satisfaction_rate: 0, // positive/(positive+negative)
        
        escalations: 0,
        last_updated: Date.now()
      },
      
      daily_stats: [],
      
      documents_usage: {},
      
      missing_knowledge: [],
      
      recent_ratings: []
    };
  }

  /**
   * Сохранение статистики в файл
   */
  async saveStats() {
    try {
      await fs.writeFile(
        this.statsFile,
        JSON.stringify(this.stats, null, 2),
        'utf-8'
      );
    } catch (error) {
      console.error('Ошибка сохранения статистики:', error);
    }
  }

  /**
   * Добавление нового сообщения в статистику
   */
  async addMessage(messageData) {
    const {
      quality_metrics,
      used_rag,
      search_results = [],
      question = ''
    } = messageData;

    if (!quality_metrics) return;

    // Обновляем общие метрики
    this.stats.overall.total_messages++;
    
    if (!quality_metrics.user_rating) {
      this.stats.overall.no_rating++;
    }

    // Обновляем средние значения (скользящее среднее)
    const n = this.stats.overall.total_messages;
    this.stats.overall.avg_similarity_score = this.updateAverage(
      this.stats.overall.avg_similarity_score,
      quality_metrics.similarity_score,
      n
    );
    this.stats.overall.avg_database_quality = this.updateAverage(
      this.stats.overall.avg_database_quality,
      quality_metrics.database_quality,
      n
    );
    this.stats.overall.avg_model_quality = this.updateAverage(
      this.stats.overall.avg_model_quality,
      quality_metrics.answer_quality,
      n
    );
    this.stats.overall.avg_overall_quality = this.updateAverage(
      this.stats.overall.avg_overall_quality,
      quality_metrics.overall_quality,
      n
    );

    // Обновляем ежедневную статистику
    this.updateDailyStats(quality_metrics);

    // Отслеживание использования документов
    if (used_rag && search_results.length > 0) {
      this.trackDocumentUsage(search_results, quality_metrics);
    }

    // Отслеживание вопросов без релевантных документов
    if (!quality_metrics.has_relevant_docs && question) {
      this.trackMissingKnowledge(question, quality_metrics.similarity_score);
    }

    this.stats.overall.last_updated = Date.now();
    await this.saveStats();
  }

  /**
   * Обновление оценки пользователя
   */
  async addUserRating(messageId, rating, quality_metrics) {
    // Обновляем счётчики оценок
    if (rating === 'positive') {
      this.stats.overall.positive_ratings++;
      if (this.stats.overall.no_rating > 0) {
        this.stats.overall.no_rating--;
      }
    } else if (rating === 'negative') {
      this.stats.overall.negative_ratings++;
      if (this.stats.overall.no_rating > 0) {
        this.stats.overall.no_rating--;
      }
    }

    // Пересчитываем user satisfaction rate
    const totalRated = this.stats.overall.positive_ratings + this.stats.overall.negative_ratings;
    if (totalRated > 0) {
      this.stats.overall.user_satisfaction_rate = 
        Math.round((this.stats.overall.positive_ratings / totalRated) * 100);
    }

    // Добавляем в recent_ratings для анализа
    this.stats.recent_ratings.unshift({
      message_id: messageId,
      rating: rating,
      quality_metrics: quality_metrics,
      timestamp: Date.now()
    });

    // Храним только последние 100 оценок
    if (this.stats.recent_ratings.length > 100) {
      this.stats.recent_ratings = this.stats.recent_ratings.slice(0, 100);
    }

    // Обновляем ежедневную статистику
    const today = this.getToday();
    const todayStats = this.getTodayStats();
    if (rating === 'positive') {
      todayStats.positive_ratings++;
    } else {
      todayStats.negative_ratings++;
    }
    this.updateDailySatisfaction(todayStats);

    this.stats.overall.last_updated = Date.now();
    await this.saveStats();
  }

  /**
   * Добавление эскалации
   */
  async addEscalation(reason, severity, quality_metrics) {
    this.stats.overall.escalations++;

    const today = this.getTodayStats();
    if (!today.escalations) {
      today.escalations = [];
    }
    
    today.escalations.push({
      reason: reason,
      severity: severity,
      quality_metrics: quality_metrics,
      timestamp: Date.now()
    });

    this.stats.overall.last_updated = Date.now();
    await this.saveStats();
  }

  /**
   * Обновление скользящего среднего
   */
  updateAverage(currentAvg, newValue, count) {
    return ((currentAvg * (count - 1)) + newValue) / count;
  }

  /**
   * Получение текущей даты в формате YYYY-MM-DD
   */
  getToday() {
    const now = new Date();
    return now.toISOString().split('T')[0];
  }

  /**
   * Получение или создание статистики за сегодня
   */
  getTodayStats() {
    const today = this.getToday();
    let todayStats = this.stats.daily_stats.find(s => s.date === today);
    
    if (!todayStats) {
      todayStats = {
        date: today,
        messages: 0,
        positive_ratings: 0,
        negative_ratings: 0,
        avg_database_quality: 0,
        avg_model_quality: 0,
        avg_overall_quality: 0,
        user_satisfaction: 0
      };
      this.stats.daily_stats.unshift(todayStats);
      
      // Храним только последние 30 дней
      if (this.stats.daily_stats.length > 30) {
        this.stats.daily_stats = this.stats.daily_stats.slice(0, 30);
      }
    }
    
    return todayStats;
  }

  /**
   * Обновление ежедневной статистики
   */
  updateDailyStats(quality_metrics) {
    const todayStats = this.getTodayStats();
    todayStats.messages++;

    const n = todayStats.messages;
    todayStats.avg_database_quality = this.updateAverage(
      todayStats.avg_database_quality,
      quality_metrics.database_quality,
      n
    );
    todayStats.avg_model_quality = this.updateAverage(
      todayStats.avg_model_quality,
      quality_metrics.answer_quality,
      n
    );
    todayStats.avg_overall_quality = this.updateAverage(
      todayStats.avg_overall_quality,
      quality_metrics.overall_quality,
      n
    );
  }

  /**
   * Обновление удовлетворённости за день
   */
  updateDailySatisfaction(todayStats) {
    const totalRated = todayStats.positive_ratings + todayStats.negative_ratings;
    if (totalRated > 0) {
      todayStats.user_satisfaction = 
        Math.round((todayStats.positive_ratings / totalRated) * 100);
    }
  }

  /**
   * Отслеживание использования документов
   */
  trackDocumentUsage(searchResults, quality_metrics) {
    searchResults.forEach(result => {
      const docId = result.metadata?.parent_doc_id || result.id;
      
      if (!this.stats.documents_usage[docId]) {
        this.stats.documents_usage[docId] = {
          doc_id: docId,
          title: result.metadata?.title || 'Unknown',
          used_count: 0,
          avg_similarity: 0,
          positive_ratings: 0,
          negative_ratings: 0
        };
      }

      const docStats = this.stats.documents_usage[docId];
      docStats.used_count++;
      docStats.avg_similarity = this.updateAverage(
        docStats.avg_similarity,
        result.score,
        docStats.used_count
      );

      if (quality_metrics.user_rating === 'positive') {
        docStats.positive_ratings++;
      } else if (quality_metrics.user_rating === 'negative') {
        docStats.negative_ratings++;
      }
    });
  }

  /**
   * Отслеживание вопросов без релевантных документов
   */
  trackMissingKnowledge(question, similarity) {
    // Проверяем, есть ли похожий вопрос
    const existing = this.stats.missing_knowledge.find(item =>
      this.isSimilarQuestion(item.question, question)
    );

    if (existing) {
      existing.frequency++;
      existing.last_asked = Date.now();
    } else {
      this.stats.missing_knowledge.push({
        question: question.substring(0, 200), // Ограничиваем длину
        similarity: similarity,
        frequency: 1,
        first_asked: Date.now(),
        last_asked: Date.now()
      });

      // Храним только топ-50 по частоте
      this.stats.missing_knowledge.sort((a, b) => b.frequency - a.frequency);
      if (this.stats.missing_knowledge.length > 50) {
        this.stats.missing_knowledge = this.stats.missing_knowledge.slice(0, 50);
      }
    }
  }

  /**
   * Простая проверка похожести вопросов
   */
  isSimilarQuestion(q1, q2) {
    const normalize = str => str.toLowerCase().replace(/[^\wа-яё]/g, '');
    const n1 = normalize(q1);
    const n2 = normalize(q2);
    
    // Если один вопрос содержит другой (или наоборот)
    return n1.includes(n2) || n2.includes(n1);
  }

  /**
   * Получение полной статистики
   */
  getStats() {
    return this.stats;
  }

  /**
   * Получение аналитики для админ-панели
   */
  getAnalytics() {
    const stats = this.stats;
    
    // Топ документов по использованию
    const topDocuments = Object.values(stats.documents_usage)
      .sort((a, b) => b.used_count - a.used_count)
      .slice(0, 10);

    // Топ проблемных вопросов
    const topMissingKnowledge = stats.missing_knowledge.slice(0, 10);

    // Последние эскалации
    const recentEscalations = stats.daily_stats
      .flatMap(day => (day.escalations || []).map(esc => ({
        ...esc,
        date: day.date
      })))
      .slice(0, 10);

    // Тренды за последние 7 дней
    const last7Days = stats.daily_stats.slice(0, 7).reverse();

    return {
      overall: stats.overall,
      trends: {
        last_7_days: last7Days,
        database_quality_trend: this.calculateTrend(last7Days, 'avg_database_quality'),
        model_quality_trend: this.calculateTrend(last7Days, 'avg_model_quality'),
        satisfaction_trend: this.calculateTrend(last7Days, 'user_satisfaction')
      },
      top_documents: topDocuments,
      top_missing_knowledge: topMissingKnowledge,
      recent_escalations: recentEscalations,
      recommendations: this.generateRecommendations()
    };
  }

  /**
   * Расчёт тренда (растёт/падает/стабильно)
   */
  calculateTrend(data, field) {
    if (data.length < 2) return 'stable';
    
    const values = data.map(d => d[field] || 0);
    const first = values.slice(0, Math.ceil(values.length / 2));
    const second = values.slice(Math.floor(values.length / 2));
    
    const avgFirst = first.reduce((a, b) => a + b, 0) / first.length;
    const avgSecond = second.reduce((a, b) => a + b, 0) / second.length;
    
    const diff = avgSecond - avgFirst;
    
    if (diff > 5) return 'up';
    if (diff < -5) return 'down';
    return 'stable';
  }

  /**
   * Генерация рекомендаций
   */
  generateRecommendations() {
    const recommendations = [];
    const stats = this.stats.overall;

    // Рекомендация 1: Качество базы данных
    if (stats.avg_database_quality < 50) {
      recommendations.push({
        type: 'database',
        priority: 'high',
        message: 'Низкое качество базы знаний. Рекомендуется добавить документы по часто задаваемым вопросам.',
        action: 'Проверьте раздел "Вопросы без ответов" и добавьте соответствующие документы.'
      });
    } else if (stats.avg_database_quality < 70) {
      recommendations.push({
        type: 'database',
        priority: 'medium',
        message: 'База знаний требует улучшения.',
        action: 'Добавьте больше документов для повышения охвата тем.'
      });
    }

    // Рекомендация 2: Качество модели
    if (stats.avg_model_quality < 50) {
      recommendations.push({
        type: 'model',
        priority: 'high',
        message: 'Низкое качество ответов модели. Требуется настройка промптов или смена модели.',
        action: 'Проверьте системный промпт и параметры модели в настройках.'
      });
    }

    // Рекомендация 3: Удовлетворённость пользователей
    if (stats.user_satisfaction_rate < 60 && (stats.positive_ratings + stats.negative_ratings) > 10) {
      recommendations.push({
        type: 'satisfaction',
        priority: 'high',
        message: `Низкая удовлетворённость пользователей (${stats.user_satisfaction_rate}%).`,
        action: 'Проанализируйте негативные оценки и улучшите базу знаний или промпты.'
      });
    }

    // Рекомендация 4: Частые эскалации
    if (stats.escalations > stats.total_messages * 0.1 && stats.total_messages > 20) {
      recommendations.push({
        type: 'escalation',
        priority: 'medium',
        message: 'Высокий процент эскалаций.',
        action: 'Система часто не может помочь пользователям. Улучшите базу знаний.'
      });
    }

    // Рекомендация 5: Вопросы без ответов
    if (this.stats.missing_knowledge.length > 0) {
      const topMissing = this.stats.missing_knowledge[0];
      if (topMissing.frequency > 3) {
        recommendations.push({
          type: 'missing_knowledge',
          priority: 'high',
          message: `Вопрос задавался ${topMissing.frequency} раз без релевантного ответа.`,
          action: `Добавьте документ по теме: "${topMissing.question}"`
        });
      }
    }

    return recommendations;
  }
}

module.exports = AnalyticsService;
