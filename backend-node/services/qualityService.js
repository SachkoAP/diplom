/**
 * Сервис оценки качества ответов
 * Анализирует три ключевых параметра:
 * 1. Качество базы данных (similarity_score)
 * 2. Качество работы модели (answer_quality)
 * 3. Удовлетворённость пользователя (user_rating)
 */

class QualityService {
  constructor() {
    this.LOW_SIMILARITY_THRESHOLD = 0.3;
    this.MEDIUM_SIMILARITY_THRESHOLD = 0.6;
    this.HIGH_SIMILARITY_THRESHOLD = 0.85;
  }

  /**
   * 1. Оценка качества базы данных (0-100)
   * Основано на similarity_score из векторного поиска
   */
  calculateDatabaseQuality(similarityScore) {
    if (similarityScore >= this.HIGH_SIMILARITY_THRESHOLD) {
      return 100; // Отлично - найдены высокорелевантные документы
    }
    if (similarityScore >= this.MEDIUM_SIMILARITY_THRESHOLD) {
      return 70; // Хорошо - есть релевантные документы
    }
    if (similarityScore >= this.LOW_SIMILARITY_THRESHOLD) {
      return 40; // Удовлетворительно - слабая релевантность
    }
    return 10; // Плохо - нет релевантных документов
  }

  /**
   * 2. Оценка качества модели (0-100)
   * Анализирует качество ответа на основе контекста и similarity
   */
  calculateModelQuality(answer, context, similarityScore, usedRag) {
    let score = 50; // Базовая оценка

    // Если использовался RAG с высокой релевантностью
    if (usedRag && similarityScore > this.MEDIUM_SIMILARITY_THRESHOLD) {
      // Проверяем, использует ли модель контекст
      const usesContext = this.checkContextUsage(answer, context);
      score = usesContext ? 85 : 35;
    } else if (usedRag && similarityScore <= this.MEDIUM_SIMILARITY_THRESHOLD) {
      // RAG с низкой релевантностью - модель должна быть осторожной
      score = 60;
    }

    // Штрафы за признаки плохого ответа
    if (answer.length < 50) {
      score -= 20; // Слишком короткий ответ
    }

    const uncertainPhrases = [
      'не знаю',
      'недостаточно информации',
      'не могу',
      'не уверен',
      'извините'
    ];
    
    const hasUncertainty = uncertainPhrases.some(phrase => 
      answer.toLowerCase().includes(phrase)
    );
    
    if (hasUncertainty) {
      score -= 15; // Модель не уверена
    }

    // Бонус за структурированный ответ
    if (answer.includes('\n') || answer.includes('•') || answer.includes('-')) {
      score += 10; // Хорошо структурирован
    }

    return Math.max(0, Math.min(100, score));
  }

  /**
   * Проверяет, использует ли ответ контекст
   */
  checkContextUsage(answer, context) {
    if (!context || context.length === 0) return false;
    
    // Извлекаем ключевые слова из контекста (простая эвристика)
    const contextWords = context
      .toLowerCase()
      .split(/\s+/)
      .filter(word => word.length > 4) // Только длинные слова
      .slice(0, 50); // Ограничиваем количество

    if (contextWords.length === 0) return false;

    const answerLower = answer.toLowerCase();
    
    // Считаем, сколько ключевых слов из контекста есть в ответе
    const matchedWords = contextWords.filter(word => 
      answerLower.includes(word)
    );

    // Если хотя бы 20% ключевых слов использовано
    return matchedWords.length / contextWords.length >= 0.2;
  }

  /**
   * Определение необходимости эскалации
   */
  shouldEscalate(metrics, userRating, messageHistory = []) {
    // ТРИГГЕР 1: Негативная оценка пользователя
    if (userRating === 'negative') {
      return {
        should: true,
        reason: 'Пользователь поставил негативную оценку',
        severity: 'high'
      };
    }

    // ТРИГГЕР 2: Плохая база данных + плохая модель
    const dbQuality = this.calculateDatabaseQuality(metrics.similarity_score);
    const modelQuality = metrics.answer_quality || 50;

    if (dbQuality < 40 && modelQuality < 50) {
      return {
        should: true,
        reason: 'Низкое качество базы знаний и модели',
        severity: 'medium'
      };
    }

    // ТРИГГЕР 3: Серия низкокачественных ответов
    if (messageHistory.length >= 3) {
      const recentMessages = messageHistory.slice(-3);
      const lowQualityCount = recentMessages.filter(msg => 
        msg.role === 'assistant' && 
        msg.quality_metrics && 
        (msg.quality_metrics.answer_quality < 50 || 
         msg.quality_metrics.similarity_score < 0.3)
      ).length;

      if (lowQualityCount >= 2) {
        return {
          should: true,
          reason: 'Последовательные ответы низкого качества',
          severity: 'medium'
        };
      }
    }

    // ТРИГГЕР 4: Критически низкое качество
    if (dbQuality < 20 || modelQuality < 30) {
      return {
        should: true,
        reason: 'Критически низкое качество ответа',
        severity: 'high'
      };
    }

    return {
      should: false,
      reason: null,
      severity: 'none'
    };
  }

  /**
   * Расчёт общего quality_score (0-100)
   */
  calculateOverallQuality(dbQuality, modelQuality, userSatisfaction = null) {
    // Веса компонентов
    const weights = {
      database: 0.4,  // 40%
      model: 0.3,     // 30%
      user: 0.3       // 30%
    };

    let score = 0;

    // База данных
    score += dbQuality * weights.database;

    // Модель
    score += modelQuality * weights.model;

    // Удовлетворённость пользователя
    if (userSatisfaction !== null) {
      // Если есть оценка пользователя
      const userScore = userSatisfaction === 'positive' ? 100 : 0;
      score += userScore * weights.user;
    } else {
      // Если оценки нет, используем среднее от DB и Model
      score += ((dbQuality + modelQuality) / 2) * weights.user;
    }

    return Math.round(score);
  }

  /**
   * Полная оценка сообщения
   */
  evaluateMessage(message, context, similarityScore, usedRag, messageHistory = []) {
    const dbQuality = this.calculateDatabaseQuality(similarityScore);
    const modelQuality = this.calculateModelQuality(message, context, similarityScore, usedRag);
    const overallQuality = this.calculateOverallQuality(dbQuality, modelQuality);

    const metrics = {
      similarity_score: similarityScore,
      has_relevant_docs: similarityScore > this.LOW_SIMILARITY_THRESHOLD,
      used_rag: usedRag,
      
      database_quality: dbQuality,
      answer_quality: modelQuality,
      overall_quality: overallQuality,
      
      user_rating: null,
      user_rated_at: null
    };

    const escalation = this.shouldEscalate(metrics, null, messageHistory);

    return {
      quality_metrics: metrics,
      needs_escalation: escalation.should,
      escalation_reason: escalation.reason,
      escalation_severity: escalation.severity
    };
  }

  /**
   * Обновление метрик после оценки пользователя
   */
  updateMetricsWithUserRating(metrics, userRating) {
    metrics.user_rating = userRating;
    metrics.user_rated_at = Date.now();
    
    // Пересчитываем overall_quality с учётом оценки пользователя
    const userSatisfaction = userRating === 'positive' ? 100 : 0;
    metrics.overall_quality = this.calculateOverallQuality(
      metrics.database_quality,
      metrics.answer_quality,
      userRating
    );

    // Проверяем необходимость эскалации
    const escalation = this.shouldEscalate(metrics, userRating);

    return {
      quality_metrics: metrics,
      needs_escalation: escalation.should,
      escalation_reason: escalation.reason,
      escalation_severity: escalation.severity
    };
  }
}

module.exports = QualityService;
