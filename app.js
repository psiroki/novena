// --- Core Application Logic & State ---
const DB_NAME = 'NovenaDB';
const DB_VERSION = 1;
const STORE_NAME = 'novenas';

let db;
let novenas = [];
let showPastNovenas = false;

// --- DOM Elements ---
const activeContainer = document.getElementById('active-novenas-container');
const pastContainer = document.getElementById('past-novenas-container');
const emptyState = document.getElementById('empty-state');
const togglePastBtn = document.getElementById('toggle-past-btn');
const addNovenaBtn = document.getElementById('add-novena-btn');

// Modal Elements
const novenaModal = document.getElementById('novena-modal');
const closeModalBtn = document.getElementById('close-modal-btn');
const novenaForm = document.getElementById('novena-form');
const modalTitle = document.getElementById('modal-title');
const deleteBtn = document.getElementById('delete-novena-btn');
const archiveBtn = document.getElementById('archive-novena-btn');
const rescheduleContainer = document.getElementById('reschedule-container');

// Data Modal Elements
const dataSettingsBtn = document.getElementById('data-settings-btn');
const dataModal = document.getElementById('data-modal');
const closeDataBtn = document.getElementById('close-data-btn');
const exportBtn = document.getElementById('export-btn');
const importFileInput = document.getElementById('import-file');

// Form Inputs
const idInput = document.getElementById('novena-id');
const nameInput = document.getElementById('novena-name');
const descInput = document.getElementById('novena-description');
const startDateInput = document.getElementById('novena-start-date');
const daysInput = document.getElementById('novena-days');
const timeInput = document.getElementById('novena-time');

// --- Initialization ---
async function initApp() {
    try {
        await initDB();
        await loadNovenas();
        setupEventListeners();
        requestNotificationPermission();
        render();
        registerServiceWorker();
    } catch (error) {
        console.error('App initialization failed:', error);
    }
}

// --- IndexedDB Wrapper ---
function initDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = (event) => reject('IndexedDB error: ' + event.target.error);

        request.onsuccess = (event) => {
            db = event.target.result;
            resolve(db);
        };

        request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
        };
    });
}

function saveNovenaToDB(novena) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.put(novena);
        
        request.onsuccess = () => resolve(novena);
        request.onerror = (event) => reject(event.target.error);
    });
}

function deleteNovenaFromDB(id) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.delete(id);
        
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
    });
}

function getAllNovenasFromDB() {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.getAll();
        
        request.onsuccess = () => resolve(request.result);
        request.onerror = (event) => reject(event.target.error);
    });
}

async function clearAllFromDB() {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.clear();
        
        request.onsuccess = () => resolve();
        request.onerror = (event) => reject(event.target.error);
    });
}

// --- Data Operations ---
async function loadNovenas() {
    const data = await getAllNovenasFromDB();
    // Sort descending by creation date
    novenas = data.sort((a, b) => b.createdAt - a.createdAt);
}

// Utility: Normalize a date string to start of day for comparison
function getStartOfDay(dateStr) {
    const d = new Date(dateStr);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}

// Calculate if a novena is inherently completed by checking constraints
function checkCompletion(novena) {
    if (novena.checkedOffUntil >= novena.totalDays - 1) {
        novena.status = 'completed';
    } else if (novena.status === 'completed' && novena.checkedOffUntil < novena.totalDays - 1) {
        // If it was marked complete but we un-checked or augmented total days
        novena.status = 'active'; 
    }
}

async function saveNovena(formData) {
    const isNew = !formData.id;
    const now = new Date();
    
    // Parse the given start date as local time (so "2024-05-10" becomes midnight local time)
    const [year, month, day] = formData.startDate.split('-');
    const startDateObj = new Date(year, month - 1, day);
    
    let novena = {};
    
    if (isNew) {
        novena = {
            id: Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 5),
            name: formData.name,
            description: formData.description,
            totalDays: formData.totalDays,
            notificationTime: formData.notificationTime,
            startDate: startDateObj.toISOString(),
            checkedOffUntil: -1, // -1 means no days checked off
            status: 'active',
            createdAt: now.getTime()
        };
    } else {
        // Find existing
        const existingIdx = novenas.findIndex(n => n.id === formData.id);
        if (existingIdx === -1) return;
        
        novena = { ...novenas[existingIdx] };
        novena.name = formData.name;
        novena.description = formData.description;
        novena.notificationTime = formData.notificationTime;
        
        // Handle changing total days (ensure we don't mess up progress if expanding)
        novena.totalDays = formData.totalDays;
        
        // If the start date changed, we should evaluate how that impacts checkedOffUntil.
        // For simplicity, we just update the startDate but keep the checked progression.
        // User can manually uncheck/recheck days if they shift the date dramatically.
        novena.startDate = startDateObj.toISOString();
        if(novena.status === 'completed') {
             // Let checkCompletion re-evaluate if we expanded dates or shifted timelines
             novena.status = 'active';
        }
    }
    
    checkCompletion(novena);
    
    // Manage scheduled notifications
    await updateNotifications(novena);
    
    await saveNovenaToDB(novena);
    
    if (isNew) {
        novenas.unshift(novena);
    } else {
        const idx = novenas.findIndex(n => n.id === novena.id);
        if (idx !== -1) novenas[idx] = novena;
    }
    
    render();
}

async function checkOffDay(novenaId, dayIndex) {
    const novena = novenas.find(n => n.id === novenaId);
    if (!novena || novena.status === 'archived') return;
    
    // Ensure all days up to this point are checked sequentially
    novena.checkedOffUntil = dayIndex;
    
    checkCompletion(novena);
    await saveNovenaToDB(novena);
    render();
}

async function archiveNovena(novenaId) {
    const novena = novenas.find(n => n.id === novenaId);
    if (!novena) return;
    
    novena.status = 'archived';
    await cancelNotifications(novena);
    await saveNovenaToDB(novena);
    render();
}

async function deleteNovena(novenaId) {
    const novena = novenas.find(n => n.id === novenaId);
    if (!novena) return;
    
    await cancelNotifications(novena);
    await deleteNovenaFromDB(novenaId);
    
    novenas = novenas.filter(n => n.id !== novenaId);
    render();
}

// --- Notifications Scheduling (via SW) ---
function requestNotificationPermission() {
    if ('Notification' in window) {
        Notification.requestPermission();
    }
}

async function updateNotifications(novena) {
    // Cancels existing, creates new if active
    await cancelNotifications(novena);
    
    if (novena.status === 'active' && 'serviceWorker' in navigator && Notification.permission === 'granted') {
        const registration = await navigator.serviceWorker.ready;
        if (registration.active) {
            registration.active.postMessage({
                type: 'SCHEDULE_NOVENA',
                novena: novena
            });
        }
    }
}

async function cancelNotifications(novena) {
    if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.ready;
        if (registration.active) {
            registration.active.postMessage({
                type: 'CANCEL_NOVENA',
                novenaId: novena.id
            });
        }
    }
}

// --- UI Rendering ---
function render() {
    const activeNovenas = novenas.filter(n => n.status === 'active');
    const pastNovenas = novenas.filter(n => n.status !== 'active');
    
    // Render Active
    if (activeNovenas.length === 0) {
        activeContainer.innerHTML = '';
        emptyState.style.display = 'flex';
    } else {
        emptyState.style.display = 'none';
        activeContainer.innerHTML = activeNovenas.map(createNovenaCardHTML).join('');
    }
    
    // Render Past
    if (pastNovenas.length === 0) {
        pastContainer.innerHTML = '<h2 class="section-title">Past Novenas</h2><p style="color:var(--text-tertiary); font-size: 0.875rem;">No completed or archived novenas yet.</p>';
    } else {
        pastContainer.innerHTML = '<h2 class="section-title">Past Novenas</h2>' + pastNovenas.map(createNovenaCardHTML).join('');
    }

    // Toggle Past Visibility
    pastContainer.classList.toggle('hidden', !showPastNovenas);
    togglePastBtn.classList.toggle('active', showPastNovenas);
    
    // Bind click events to dynamically generated buttons/circles
    bindDynamicEvents();
}

function createNovenaCardHTML(novena) {
    const start = new Date(novena.startDate);
    const startString = start.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    
    // Calculate progress
    const completedDays = novena.checkedOffUntil + 1;
    const progressPercent = Math.min(100, Math.max(0, (completedDays / novena.totalDays) * 100));
    
    // Determine the current active day index relative to real time (for local highlighting)
    const today = new Date();
    today.setHours(0,0,0,0);
    const startDay = new Date(start);
    startDay.setHours(0,0,0,0);
    
    const diffTime = today.getTime() - startDay.getTime();
    const currentDayIndex = Math.floor(diffTime / (1000 * 60 * 60 * 24));
    
    // Construct Days Grid
    let daysHTML = '';
    for (let i = 0; i < novena.totalDays; i++) {
        const isCompleted = i <= novena.checkedOffUntil;
        const isToday = i === currentDayIndex;
        // Rules for clicking: can only click sequential days. We disable days beyond current logical progress unless active.
        // For simplicity: users can check up to Day N. If they click Day 3, 1-3 get checked.
        // We only explicitly disable them if the novena is archived.
        const disabledClass = novena.status === 'archived' ? 'disabled' : '';
        const completedClass = isCompleted ? 'completed' : '';
        const todayClass = isToday ? 'today' : '';
        
        daysHTML += `
            <div tabindex="0" class="day-circle ${completedClass} ${todayClass} ${disabledClass}" 
                 data-id="${novena.id}" data-day="${i}"
                 ${novena.status === 'archived' ? '' : 'role="button" aria-label="Day ' + (i+1) + (isCompleted ? ', completed' : '') + '"'}>
                ${i + 1}
            </div>
        `;
    }

    return `
        <article class="novena-card ${novena.status === 'completed' ? 'completed' : ''} ${novena.status === 'archived' ? 'archived' : ''}">
            <div class="card-status status-${novena.status}">${novena.status}</div>
            <div class="card-header">
                <h3 class="card-title">${escapeHTML(novena.name)}</h3>
            </div>
            ${novena.description ? `<p class="card-desc">${escapeHTML(novena.description)}</p>` : ''}
            
            <div class="card-meta">
                <span class="meta-item">🗓️ ${startString}</span>
                <span class="meta-item">⏰ ${novena.notificationTime}</span>
            </div>
            
            <div class="progress-container">
                <div class="progress-header">
                    <span>Progress: ${completedDays} / ${novena.totalDays} Days</span>
                    <span>${Math.round(progressPercent)}%</span>
                </div>
                <div class="progress-bar-bg">
                    <div class="progress-bar-fill" style="width: ${progressPercent}%"></div>
                </div>
                <div class="days-grid">
                    ${daysHTML}
                </div>
            </div>
            
            <div class="card-actions">
                <button class="secondary-btn w-full edit-novena-btn" data-id="${novena.id}">Edit Options</button>
            </div>
        </article>
    `;
}

function bindDynamicEvents() {
    document.querySelectorAll('.edit-novena-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const id = e.target.getAttribute('data-id');
            openNovenaModal(id);
        });
    });

    document.querySelectorAll('.day-circle:not(.disabled)').forEach(circle => {
        circle.addEventListener('click', (e) => {
            const id = e.target.getAttribute('data-id');
            const day = parseInt(e.target.getAttribute('data-day'), 10);
            checkOffDay(id, day);
        });
        
        // Keyboard accessibility
        circle.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                const id = e.target.getAttribute('data-id');
                const day = parseInt(e.target.getAttribute('data-day'), 10);
                checkOffDay(id, day);
            }
        });
    });
}

// --- Modals & Events ---
function setupEventListeners() {
    // Toggle past
    togglePastBtn.addEventListener('click', () => {
        showPastNovenas = !showPastNovenas;
        render();
    });

    // Modals
    addNovenaBtn.addEventListener('click', () => openNovenaModal());
    closeModalBtn.addEventListener('click', closeNovenaModal);
    
    dataSettingsBtn.addEventListener('click', () => {
        dataModal.classList.remove('hidden');
    });
    closeDataBtn.addEventListener('click', () => {
        dataModal.classList.add('hidden');
    });

    // Novena Form Submit
    novenaForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const formData = {
            id: idInput.value || null,
            name: nameInput.value.trim(),
            description: descInput.value.trim(),
            startDate: startDateInput.value,
            totalDays: parseInt(daysInput.value, 10),
            notificationTime: timeInput.value
        };
        
        await saveNovena(formData);
        closeNovenaModal();
    });
    
    // Delete action
    deleteBtn.addEventListener('click', async () => {
        const id = idInput.value;
        if (id && confirm('Are you sure you want to delete this novena? All progress will be lost.')) {
            await deleteNovena(id);
            closeNovenaModal();
        }
    });

    // Archive action
    archiveBtn.addEventListener('click', async () => {
        const id = idInput.value;
        if (id) {
            await archiveNovena(id);
            closeNovenaModal();
        }
    });

    // Export Data 
    exportBtn.addEventListener('click', () => {
        exportData();
    });

    // Import Data
    importFileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            importData(e.target.files[0]);
        }
    });
}

function openNovenaModal(novenaId = null) {
    if (novenaId) {
        const novena = novenas.find(n => n.id === novenaId);
        if (!novena) return;
        
        modalTitle.textContent = 'Edit Novena';
        idInput.value = novena.id;
        nameInput.value = novena.name;
        descInput.value = novena.description || '';
        daysInput.value = novena.totalDays;
        timeInput.value = novena.notificationTime;
        
        // Format ISO date to YYYY-MM-DD for the input[type=date]
        const objDate = new Date(novena.startDate);
        const yyyy = objDate.getFullYear();
        const mm = String(objDate.getMonth() + 1).padStart(2, '0');
        const dd = String(objDate.getDate()).padStart(2, '0');
        startDateInput.value = `${yyyy}-${mm}-${dd}`;
        
        deleteBtn.classList.remove('hidden');
        if (novena.status !== 'archived') {
            archiveBtn.classList.remove('hidden');
        } else {
            archiveBtn.classList.add('hidden');
        }
    } else {
        modalTitle.textContent = 'New Novena';
        idInput.value = '';
        nameInput.value = '';
        descInput.value = '';
        daysInput.value = 9;
        timeInput.value = '08:30';
        
        // Set to today by default
        const today = new Date();
        const yyyy = today.getFullYear();
        const mm = String(today.getMonth() + 1).padStart(2, '0');
        const dd = String(today.getDate()).padStart(2, '0');
        startDateInput.value = `${yyyy}-${mm}-${dd}`;
        
        deleteBtn.classList.add('hidden');
        archiveBtn.classList.add('hidden');
        
        // Request notification permission smoothly if adding a new novena
        requestNotificationPermission();
    }
    
    novenaModal.classList.remove('hidden');
    nameInput.focus();
}

function closeNovenaModal() {
    novenaModal.classList.add('hidden');
    novenaForm.reset();
}

// --- Import / Export ---
function exportData() {
    const dataStr = JSON.stringify(novenas, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    
    const a = document.createElement('a');
    a.href = url;
    a.download = `novenas_backup_${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function importData(file) {
    const reader = new FileReader();
    reader.onload = async (event) => {
        try {
            const importedNovenas = JSON.parse(event.target.result);
            
            if (!Array.isArray(importedNovenas)) throw new Error('Invalid format');
            
            // Validate basic structure on first item roughly
            if (importedNovenas.length > 0 && !importedNovenas[0].hasOwnProperty('id')) {
                throw new Error('Invalid schema format');
            }

            if (confirm(`This will import ${importedNovenas.length} novenas. Existing novenas with the same ID will be overwritten. Proceed?`)) {
                for (const novena of importedNovenas) {
                    await saveNovenaToDB(novena);
                    await updateNotifications(novena);
                }
                await loadNovenas();
                render();
                alert('Import successful');
                dataModal.classList.add('hidden');
            }
        } catch (err) {
            console.error(err);
            alert('Failed to parse file. Make sure it is a valid backup.json from Novena Tracker.');
        } finally {
            importFileInput.value = ''; // Reset file input
        }
    };
    reader.readAsText(file);
}

// Utility
function escapeHTML(str) {
    if (!str) return '';
    return str.replace(/[&<>'"]/g, 
        tag => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            "'": '&#39;',
            '"': '&quot;'
        }[tag])
    );
}

// Service Worker Registration
function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js')
            .then(registration => {
                console.log('SW Registered with scope:', registration.scope);
            })
            .catch(error => {
                console.error('SW Registration Failed:', error);
            });
    }
}

// Start
initApp();
