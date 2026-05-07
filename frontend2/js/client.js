// Клиентский чат RAG Консультант (Duralux UI)

// Автоматическое определение базового URL
const API_BASE = (function() {
    if (window.API_BASE_URL) return window.API_BASE_URL;
    const m = window.location.pathname.match(/^(.+\/hs\/\w+)/);
    return m ? window.location.origin + m[1] : window.location.origin;
})();

let currentRequestId = null;
let currentSessionId = null;
let isLoading = false;
let negativeRatingsCount = 0;

// Генератор UUID
function generateUUID() {
    const hex = () => Math.floor(Math.random() * 16).toString(16);
    const segment = (length) => Array.from({ length }, hex).join('');
    return `${segment(8)}-${segment(4)}-${segment(4)}-${segment(4)}-${segment(12)}`;
}

// Инициализация
document.addEventListener('DOMContentLoaded', () => {
    currentSessionId = localStorage.getItem('session_id');
    if (!currentSessionId) {
        currentSessionId = generateUUID();
        localStorage.setItem('session_id', currentSessionId);
    }
    
    checkSession();
    loadSessions();
    
    // Обработка отправки сообщения
    const sendBtn = document.querySelector('.send-message a');
    const input = document.querySelector('.emoji-picker');
    
    if (sendBtn) {
        sendBtn.addEventListener('click', sendMessage);
    }
    
    if (input) {
        input.addEventListener('keypress', handleKeyPress);
    }
    
    // Показываем приветствие
    showWelcomeMessage();
});

// Проверка сессии
async function checkSession() {
    try {
        const response = await fetch(`${API_BASE}/api/auth/check-session`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                session_id: currentSessionId,
                type: 'client'
            })
        });
        const result = await response.json();
        if (!result.allowed) {
            console.warn(result.message);
        }
    } catch (error) {
        console.error('Ошибка проверки сессии:', error);
    }
}

// === Сессии ===

async function loadSessions() {
    try {
        const response = await fetch(`${API_BASE}/api/chat/sessions`);
        const sessions = await response.json();
        
        const sessionsList = document.querySelector('.content-sidebar-items');
        if (!sessionsList) return;
        
        if (sessions.length === 0) {
            sessionsList.innerHTML = `
                <div class="p-4 text-center text-muted">
                    <i class="feather-message-circle fs-1 mb-3 d-block"></i>
                    <span>Нет вопросов</span>
                </div>
            `;
            return;
        }
        
        sessions.sort((a, b) => b.created_at - a.created_at);
        
        sessionsList.innerHTML = sessions.map((session, index) => {
            const requestNum = sessions.length - index;
            const theme = session.title || 'Новый запрос';
            const isActive = session.id === currentRequestId;
            const dateStr = formatDateShort(session.created_at);
            
            const color = session.color || getSessionColor(session.id);
            return `
            <div class="p-4 d-flex position-relative border-bottom rag-session-item ${isActive ? 'bg-soft-primary' : ''}" 
                 onclick="loadSession('${session.id}')" style="cursor: pointer;">
                <div style="width:40px;height:40px;min-width:40px;border-radius:50%;background:${color};display:flex;align-items:center;justify-content:center;flex-shrink:0;box-shadow:0 1px 3px rgba(0,0,0,0.15);">
                    <span style="font-size:11px;font-weight:400;color:#555;">№</span><span style="font-size:13px;font-weight:700;color:#555;">${requestNum}</span>
                </div>
                <div class="ms-3 item-desc" style="flex: 1;">
                    <div class="w-100 d-flex align-items-center justify-content-between">
                        <a href="javascript:void(0);" class="hstack gap-2 me-2">
                            <span>${escapeHtml(theme)}</span>
                            <span class="fs-10 fw-medium text-muted text-uppercase d-none d-sm-block">${dateStr}</span>
                        </a>
                        <div class="dropdown">
                            <a href="javascript:void(0)" class="avatar-text avatar-sm" data-bs-toggle="dropdown" onclick="event.stopPropagation();">
                                <i class="feather-more-vertical"></i>
                            </a>
                            <ul class="dropdown-menu dropdown-menu-end overflow-auto">
                                <li>
                                    <a href="javascript:void(0)" class="dropdown-item" onclick="event.stopPropagation(); deleteSession('${session.id}')">
                                        <i class="feather-trash-2 me-3"></i>
                                        <span>Удалить</span>
                                    </a>
                                </li>
                            </ul>
                        </div>
                    </div>
                    <p class="fs-12 fw-semibold text-dark mt-2 mb-0 text-truncate-2-line">Задача №${requestNum}</p>
                </div>
            </div>
            `;
        }).join('');
    } catch (error) {
        console.error('Ошибка загрузки сессий:', error);
    }
}

async function loadSession(requestId) {
    try {
        currentRequestId = requestId;
        
        // Сбрасываем состояние кнопки поддержки при смене задачи
        resetSupportState();
        
        const response = await fetch(`${API_BASE}/api/chat/history/${requestId}`);
        const messages = await response.json();
        
        const chatMessages = document.querySelector('.content-area-body');
        const sessions = await getAllSessions();
        const session = sessions.find(s => s.id === requestId);
        
        if (!session) return;
        
        const sortedSessions = sessions.sort((a, b) => b.created_at - a.created_at);
        const requestNum = sortedSessions.length - sortedSessions.findIndex(s => s.id === requestId);
        const dateStr = formatDateShort(session.created_at);
        const theme = session.title || '';
        
        // Обновляем заголовок
        updateSessionHeader(requestNum, dateStr, theme);
        
        // Очищаем и показываем сообщения
        chatMessages.innerHTML = '';
        messages.forEach(msg => {
            addMessageToChat(msg);
        });
        
        // Если по этой задаче уже создано обращение в поддержку — показываем баннер
        if (session.support_requested) {
            const banner = document.createElement('div');
            banner.className = 'text-center py-3';
            banner.innerHTML = `
                <span class="badge" style="background:#e8f5e9; color:#2e7d32; font-size:13px; padding:8px 16px; border-radius:20px; font-weight:500;">
                    <i class="feather-check-circle me-1"></i> Обращение в поддержку создано
                </span>
            `;
            chatMessages.appendChild(banner);
        }
        
        loadSessions();
        scrollToBottom();
    } catch (error) {
        console.error('Ошибка загрузки истории:', error);
    }
}

async function getAllSessions() {
    const response = await fetch(`${API_BASE}/api/chat/sessions`);
    return await response.json();
}

function updateSessionHeader(requestNum, dateStr, theme) {
    const titleEl = document.getElementById('sessionTitle');
    const subtitleEl = document.getElementById('sessionSubtitle');
    
    if (titleEl) {
        if (theme) {
            titleEl.textContent = `${theme} (№${requestNum})`;
        } else {
            titleEl.textContent = `Задача №${requestNum} от ${dateStr}`;
        }
    }
    if (subtitleEl) {
        subtitleEl.textContent = 'Активен';
    }
}

async function deleteSession(sessionId) {
    if (!confirm('Закрыть этот вопрос?')) return;
    
    try {
        await fetch(`${API_BASE}/api/chat/session/${sessionId}`, {
            method: 'DELETE'
        });
        
        if (currentRequestId === sessionId) {
            currentRequestId = null;
            showWelcomeMessage();
        }
        
        loadSessions();
    } catch (error) {
        console.error('Ошибка удаления сессии:', error);
    }
}

// Сбросить состояние кнопки поддержки (при смене задачи)
function resetSupportState() {
    const container = document.getElementById('supportButtonContainer');
    const inputContainer = document.getElementById('messageInputContainer');
    if (container) container.style.display = 'none';
    if (inputContainer) inputContainer.style.display = 'flex';
    negativeRatingsCount = 0;
}

function startNewSession() {
    currentRequestId = null;
    resetSupportState();
    showWelcomeMessage();
}

function showWelcomeMessage() {
    const chatMessages = document.querySelector('.content-area-body');
    if (!chatMessages) return;
    
    chatMessages.innerHTML = `
        <div class="text-center py-5">
            <div class="avatar-text avatar-lg bg-primary text-white mx-auto mb-3" style="width: 80px; height: 80px; font-size: 28px; display: flex; align-items: center; justify-content: center;">
                AI
            </div>
            <h4 class="fw-bolder">Добро пожаловать в RAG Консультант!</h4>
            <p class="text-muted" style="max-width: 500px; margin: 10px auto;">
                Задайте свой вопрос ниже. Консультант попытается ответить, используя свой опыт. 
                При необходимости будет произведен поиск в базе знаний.
            </p>
        </div>
    `;
    
    const titleEl = document.getElementById('sessionTitle');
    const subtitleEl = document.getElementById('sessionSubtitle');
    if (titleEl) titleEl.textContent = 'RAG Консультант';
    if (subtitleEl) subtitleEl.textContent = 'Задайте свой вопрос';
    
    const input = document.querySelector('.emoji-picker');
    if (input) {
        input.value = '';
        input.focus();
    }
    
    loadSessions();
}

// === Отправка сообщений ===

async function sendMessage() {
    const input = document.querySelector('.emoji-picker');
    if (!input) return;
    
    const message = input.value.trim();
    if (!message || isLoading) return;
    
    input.value = '';
    
    // Убираем приветствие
    const welcomeMsg = document.querySelector('.content-area-body .text-center.py-5');
    if (welcomeMsg) welcomeMsg.remove();
    
    // Добавляем сообщение пользователя
    const userMsg = {
        id: generateId(),
        role: 'user',
        content: message,
        timestamp: Date.now()
    };
    addMessageToChat(userMsg);
    
    // Показываем индикатор загрузки
    showTypingIndicator();
    setLoading(true);
    
    try {
        const response = await fetch(`${API_BASE}/api/chat/message`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: message,
                request_id: currentRequestId,
                session_id: currentSessionId
            })
        });
        
        const data = await response.json();
        
        const wasNew = !currentRequestId;
        currentRequestId = data.request_id;
        
        if (wasNew) {
            const sessions = await getAllSessions();
            const sortedSessions = sessions.sort((a, b) => b.created_at - a.created_at);
            const requestNum = sortedSessions.length;
            const dateStr = formatDateShort(Date.now());
            updateSessionHeader(requestNum, dateStr, '');
        }
        
        hideTypingIndicator();
        
        addMessageToChat({
            ...data.assistant_message,
            used_rag: data.used_rag,
            similarity_score: data.similarity_score
        });
        
        if (data.title) {
            const sessions = await getAllSessions();
            const sortedSessions = sessions.sort((a, b) => b.created_at - a.created_at);
            const session = sortedSessions.find(s => s.id === currentRequestId);
            if (session) {
                const requestNum = sortedSessions.length - sortedSessions.findIndex(s => s.id === currentRequestId);
                const dateStr = formatDateShort(session.created_at);
                updateSessionHeader(requestNum, dateStr, data.title);
            }
        }
        
        loadSessions();
        
    } catch (error) {
        console.error('Ошибка отправки сообщения:', error);
        hideTypingIndicator();
        addSystemMessage('Ошибка отправки сообщения. Попробуйте снова.');
    } finally {
        setLoading(false);
        if (input) input.focus();
    }
}

function handleKeyPress(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
    }
}

// === Отображение сообщений ===

function addMessageToChat(message) {
    const chatMessages = document.querySelector('.content-area-body');
    if (!chatMessages) return;
    
    const isUser = message.role === 'user';
    const time = formatTime(message.timestamp);
    
    const msgDiv = document.createElement('div');
    msgDiv.className = `single-chat-item mb-4`;
    msgDiv.dataset.messageId = message.id;
    
    let ragBadge = '';
    if (!isUser && message.used_rag) {
        const score = (message.similarity_score * 100).toFixed(0);
        ragBadge = `<span class="badge bg-soft-primary text-primary ms-2" title="Использован поиск в базе знаний (релевантность: ${score}%)">RAG ${score}%</span>`;
    }
    
    // Кнопки оценки
    let ratingButtons = '';
    if (!isUser && message.id) {
        const hasRating = message.quality_metrics && message.quality_metrics.user_rating;
        const userRating = hasRating ? message.quality_metrics.user_rating : null;
        
        ratingButtons = `
            <div class="message-rating d-flex gap-2 mt-2" data-message-id="${message.id}">
                <button class="rating-btn-custom rating-positive ${userRating === 'positive' ? 'voted-positive' : ''}" 
                        onclick="rateMessage('${message.id}', 'positive')" 
                        title="Помогло"
                        ${hasRating ? 'disabled' : ''}>
                    <i class="feather-thumbs-up"></i>
                </button>
                <button class="rating-btn-custom rating-negative ${userRating === 'negative' ? 'voted-negative' : ''}" 
                        onclick="rateMessage('${message.id}', 'negative')" 
                        title="Не помогло"
                        ${hasRating ? 'disabled' : ''}>
                    <i class="feather-thumbs-down"></i>
                </button>
            </div>
        `;
    }
    
    if (isUser) {
        msgDiv.innerHTML = `
            <div class="d-flex flex-row-reverse align-items-center gap-3 mb-2">
                <div class="avatar-text bg-primary text-white">Вы</div>
                <div class="d-flex flex-row-reverse align-items-center gap-2">
                    <span class="fs-11 text-muted">${time}</span>
                </div>
            </div>
            <div style="display: flex; justify-content: flex-end;">
                <div class="p-3 rounded-4" style="background: #FAFAFA; min-width: 60%; max-width: 80%; border: 1px solid #eee;">
                    <p class="mb-0">${escapeHtml(message.content).replace(/\n/g, '<br>')}</p>
                </div>
            </div>
        `;
    } else {
        msgDiv.innerHTML = `
            <div class="d-flex align-items-center gap-3 mb-2">
                <div class="avatar-text bg-soft-primary text-primary">AI</div>
                <div class="d-flex align-items-center gap-2">
                    <span class="fs-11 text-muted">${time}</span>
                    ${ragBadge}
                </div>
            </div>
            <div class="p-3 rounded-4" style="background: #F2F2F2; max-width: 80%;">
                <p class="mb-0" style="color: #000080;">${escapeHtml(message.content).replace(/\n/g, '<br>')}</p>
                ${ratingButtons}
            </div>
        `;
    }
    
    chatMessages.appendChild(msgDiv);
    scrollToBottom();
}

function showTypingIndicator() {
    const chatMessages = document.querySelector('.content-area-body');
    if (!chatMessages) return;
    
    // Удаляем старый индикатор если есть
    const oldIndicator = document.getElementById('typingIndicator');
    if (oldIndicator) oldIndicator.remove();
    
    const indicator = document.createElement('div');
    indicator.id = 'typingIndicator';
    indicator.className = 'single-chat-item mb-4';
    indicator.innerHTML = `
        <div class="d-flex align-items-center gap-3 mb-2">
            <div class="avatar-text bg-soft-primary text-primary">AI</div>
            <span class="fs-11 text-muted">Печатает</span>
        </div>
        <div class="p-3 rounded-4" style="background: #F2F2F2; max-width: 100px;">
            <div class="d-flex align-items-center gap-2">
                <span class="typing-dot"></span>
                <span class="typing-dot"></span>
                <span class="typing-dot"></span>
            </div>
        </div>
    `;
    chatMessages.appendChild(indicator);
    scrollToBottom();
}

function hideTypingIndicator() {
    const indicator = document.getElementById('typingIndicator');
    if (indicator) indicator.remove();
}

function addSystemMessage(text) {
    const chatMessages = document.querySelector('.content-area-body');
    if (!chatMessages) return;
    
    const msgDiv = document.createElement('div');
    msgDiv.className = 'text-center py-2';
    msgDiv.innerHTML = `<span class="badge bg-soft-danger text-danger">${escapeHtml(text)}</span>`;
    chatMessages.appendChild(msgDiv);
    scrollToBottom();
}

function setLoading(loading) {
    isLoading = loading;
    const sendBtn = document.querySelector('.send-message a');
    const input = document.querySelector('.emoji-picker');
    
    if (sendBtn) {
        if (loading) {
            sendBtn.innerHTML = '<i class="feather-loader"></i>';
            sendBtn.style.pointerEvents = 'none';
        } else {
            sendBtn.innerHTML = '<i class="feather-send"></i>';
            sendBtn.style.pointerEvents = 'auto';
        }
    }
    if (input) {
        input.disabled = loading;
    }
}

function scrollToBottom() {
    const doScroll = () => {
        const chatBody = document.querySelector('.content-area-body');
        if (chatBody) {
            chatBody.scrollTop = chatBody.scrollHeight;
        }
    };
    doScroll();
    setTimeout(doScroll, 100);
    setTimeout(doScroll, 400);
}

// === Утилиты ===

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function formatTime(timestamp) {
    const date = new Date(timestamp);
    return date.toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit'
    });
}

function formatDateShort(timestamp) {
    const date = new Date(timestamp);
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = String(date.getFullYear()).slice(-2);
    return `${day}.${month}.${year}`;
}

function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2);
}

// === Оценка сообщений ===

async function rateMessage(messageId, rating) {
    try {
        if (!currentRequestId) {
            console.error('Cannot rate message: no active request');
            return;
        }
        
        const response = await fetch(`${API_BASE}/api/chat/rate-message`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                request_id: currentRequestId,
                message_id: messageId,
                rating: rating
            })
        });
        
        const data = await response.json();
        
        if (data.success) {
            const ratingDiv = document.querySelector(`.message-rating[data-message-id="${messageId}"]`);
            if (ratingDiv) {
                const buttons = ratingDiv.querySelectorAll('button');
                buttons.forEach(btn => {
                    btn.disabled = true;
                    btn.classList.remove('voted-positive', 'voted-negative');
                });
                
                const ratedBtn = ratingDiv.querySelector(`.rating-${rating}`);
                if (ratedBtn) {
                    ratedBtn.classList.add(rating === 'positive' ? 'voted-positive' : 'voted-negative');
                }
            }
            
            if (data.needs_escalation) {
                showEscalationNotice(data.escalation_reason);
            }
            
            if (rating === 'negative') {
                negativeRatingsCount++;
                if (negativeRatingsCount === 1) {
                    // Первый минус — ненавязчиво предлагаем поддержку
                    showSupportButton();
                } else {
                    // Второй и последующие минусы — предупреждение + автоматически открываем форму
                    showSecondNegativeNotice();
                }
            }
        }
    } catch (error) {
        console.error('Ошибка оценки сообщения:', error);
    }
}

function showSecondNegativeNotice() {
    // Показываем уведомление вверху страницы
    const notice = document.createElement('div');
    notice.className = 'position-fixed w-100';
    notice.style.cssText = 'top: 0; left: 0; z-index: 9999; padding: 0;';
    notice.innerHTML = `
        <div class="alert alert-warning mb-0 rounded-0 d-flex align-items-center gap-3" style="font-size: 14px; padding: 14px 20px; border: none; border-bottom: 2px solid #e0a800;">
            <i class="feather-alert-triangle fs-5"></i>
            <div>
                <strong>Ответы не помогли решить вопрос.</strong> 
                Подготавливаем обращение в поддержку — специалист займётся вашим вопросом лично.
            </div>
        </div>
    `;
    document.body.appendChild(notice);

    // Через 2.5 секунды убираем уведомление и открываем форму
    setTimeout(() => {
        notice.remove();
        openSupportModal();
    }, 2500);
}

function showEscalationNotice(reason) {
    const notice = document.createElement('div');
    notice.className = 'alert alert-warning position-fixed';
    notice.style.cssText = 'top: 70px; left: 50%; transform: translateX(-50%); z-index: 9999; max-width: 500px; box-shadow: 0 4px 12px rgba(0,0,0,0.15);';
    notice.innerHTML = `
        <button type="button" class="btn-close float-end" onclick="this.parentElement.remove()"></button>
        <strong>Обратная связь принята</strong><br>
        Мы отметили, что этот ответ вам не помог. Если проблема сохраняется, пожалуйста, уточните свой вопрос или свяжитесь с поддержкой.
    `;
    document.body.appendChild(notice);
    setTimeout(() => notice.remove(), 8000);
}

function showSupportButton() {
    const container = document.getElementById('supportButtonContainer');
    const inputContainer = document.getElementById('messageInputContainer');
    if (container && container.style.display === 'none') {
        // Скрываем поле ввода, показываем кнопку поддержки
        if (inputContainer) inputContainer.style.display = 'none';
        container.style.display = 'block';
        container.style.opacity = '0';
        container.style.transform = 'translateY(10px)';
        setTimeout(() => {
            container.style.transition = 'all 0.3s ease';
            container.style.opacity = '1';
            container.style.transform = 'translateY(0)';
        }, 10);
    }
}

async function openSupportModal() {
    try {
        const response = await fetch(`${API_BASE}/api/chat/history/${currentRequestId}`);
        const messages = await response.json();
        
        const sessions = await getAllSessions();
        const session = sessions.find(s => s.id === currentRequestId);
        const theme = session?.title || 'Вопрос без темы';
        
        let conversation = '';
        messages.forEach(msg => {
            const time = formatTime(msg.timestamp);
            const role = msg.role === 'user' ? 'Пользователь' : 'AI Консультант';
            conversation += `[${time}] ${role}:\n${msg.content}\n\n`;
        });
        
        document.getElementById('supportSubject').value = theme;
        document.getElementById('supportMessage').value = conversation;
        
        // Открываем модальное окно Bootstrap
        const modal = new bootstrap.Modal(document.getElementById('supportModal'));
        modal.show();
    } catch (error) {
        console.error('Ошибка открытия формы поддержки:', error);
        alert('Ошибка при подготовке обращения. Попробуйте еще раз.');
    }
}

async function sendSupportRequest() {
    try {
        const subject = document.getElementById('supportSubject').value;
        const message = document.getElementById('supportMessage').value;
        
        if (!subject || !message) {
            alert('Заполните все поля');
            return;
        }
        
        const response = await fetch(`${API_BASE}/api/support/create-request`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                subject: subject,
                message: message,
                request_id: currentRequestId,
                session_id: currentSessionId
            })
        });
        
        const data = await response.json();
        
        if (data.success) {
            const modal = bootstrap.Modal.getInstance(document.getElementById('supportModal'));
            if (modal) modal.hide();
            
            const container = document.getElementById('supportButtonContainer');
            if (container) {
                container.style.display = 'none';
            }
            
            // Восстанавливаем поле ввода
            const inputContainer = document.getElementById('messageInputContainer');
            if (inputContainer) inputContainer.style.display = 'flex';
            
            showSupportSuccessNotification(subject);
        } else {
            alert('Ошибка при отправке обращения: ' + (data.error || 'Неизвестная ошибка'));
        }
    } catch (error) {
        console.error('Ошибка отправки обращения:', error);
        alert('Ошибка при отправке обращения. Попробуйте еще раз.');
    }
}

function showSupportSuccessNotification(subject) {
    // Показываем плавающий toast (не блокирует интерфейс, сам исчезает)
    const toast = document.createElement('div');
    toast.style.cssText = 'position:fixed; bottom:30px; right:30px; z-index:9999; max-width:420px; animation: fadeInUp 0.3s ease;';
    toast.innerHTML = `
        <div class="alert alert-success d-flex align-items-center gap-2 shadow-lg" style="border-radius:12px; padding:14px 20px;">
            <i class="feather-check-circle fs-5 flex-shrink-0"></i>
            <div>
                <strong>Обращение в поддержку создано!</strong><br>
                <span style="font-size:13px;">${escapeHtml(subject)}</span>
            </div>
        </div>
    `;
    document.body.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.4s ease';
        setTimeout(() => toast.remove(), 400);
    }, 5000);
}

// Палитра цветов для кружков задач
const EXCEL_PASTEL_COLORS = [
    '#BDD7EE', '#FCE4D6', '#E2EFDA', '#FFF2CC',
    '#E2D9F3', '#DEEAF1', '#F8CBAD', '#C6EFCE',
    '#FFEB9C', '#D6DCE4', '#FCE4EC', '#D1F2EB'
];

// Получить цвет задачи (стойкий: сохраняется в localStorage по ID сессии)
function getSessionColor(sessionId) {
    const key = 'sc_' + sessionId;
    let color = localStorage.getItem(key);
    if (!color) {
        // Детерминированный хэш по ID → один и тот же цвет при каждом запуске
        let hash = 0;
        for (let i = 0; i < sessionId.length; i++) {
            hash = ((hash << 5) - hash + sessionId.charCodeAt(i)) | 0;
        }
        color = EXCEL_PASTEL_COLORS[Math.abs(hash) % EXCEL_PASTEL_COLORS.length];
        localStorage.setItem(key, color);
    }
    return color;
}
