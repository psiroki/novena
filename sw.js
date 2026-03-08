const CACHE_NAME = 'novena-v1.1';
const ASSETS = [
    './',
    './index.html',
    './index.css',
    './app.js',
    './manifest.json'
];

// Offline Caching
self.addEventListener('install', event => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then(cache => {
            return cache.addAll(ASSETS);
        })
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(self.clients.claim());
    // Cleanup old caches if we bump CACHE_NAME
    event.waitUntil(
        caches.keys().then(keys => {
            return Promise.all(
                keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
            );
        })
    );
});

self.addEventListener('fetch', event => {
    // Network first, fallback to cache strategy for index.html
    // Cache first for assets
    if (event.request.mode === 'navigate') {
        event.respondWith(
            fetch(event.request).catch(() => caches.match('/index.html'))
        );
    } else {
        event.respondWith(
            caches.match(event.request).then(response => {
                return response || fetch(event.request).then(fetchRes => {
                    return caches.open(CACHE_NAME).then(cache => {
                        cache.put(event.request.url, fetchRes.clone());
                        return fetchRes;
                    });
                });
            })
        );
    }
});

// Notifications Management
// In a true serverless offline PWA, reliable long-term background scheduling 
// without a Push Service is constrained by browser lifecycle policies.
// We use a memory map to hold timeouts while the SW is alive.
const notificationTimers = new Map();

self.addEventListener('message', event => {
    const data = event.data;
    
    if (data.type === 'SCHEDULE_NOVENA') {
        scheduleNovenaNotifications(data.novena);
    } else if (data.type === 'CANCEL_NOVENA') {
        cancelNovenaNotifications(data.novenaId);
    }
});

function scheduleNovenaNotifications(novena) {
    // Cancel existing
    cancelNovenaNotifications(novena.id);
    
    const startDate = new Date(novena.startDate);
    startDate.setHours(0, 0, 0, 0);
    
    // Parse time
    const [hours, minutes] = novena.notificationTime.split(':').map(Number);
    
    const now = new Date();
    
    // Create notifications for each remaining day
    for (let i = 0; i < novena.totalDays; i++) {
        // Only schedule for days not yet explicitly checked off
        if (i <= novena.checkedOffUntil) continue;
        
        const targetDate = new Date(startDate);
        targetDate.setDate(targetDate.getDate() + i);
        targetDate.setHours(hours, minutes, 0, 0);
        
        const timeUntil = targetDate.getTime() - now.getTime();
        
        // If it's in the future, schedule it
        if (timeUntil > 0) {
            const notifId = `${novena.id}_${i}`;
            
            // Limit to roughly a month out to avoid max timeout issues
            const maxInt = 2147483647; 
            if (timeUntil <= maxInt) {
                const timerId = setTimeout(() => {
                    fireNotification(novena.name, i + 1, notifId, novena.id);
                }, timeUntil);
                
                notificationTimers.set(notifId, timerId);
            }
        }
    }
}

function cancelNovenaNotifications(novenaId) {
    // Collect keys to delete
    const keysToDelete = [];
    for (const [key, timerId] of notificationTimers.entries()) {
        if (key.startsWith(novenaId + '_')) {
            clearTimeout(timerId);
            keysToDelete.push(key);
        }
    }
    
    keysToDelete.forEach(key => notificationTimers.delete(key));
}

function fireNotification(name, dayNum, notifId, novenaId) {
    self.registration.showNotification(`Novena: ${name}`, {
        body: `It's time for Day ${dayNum} of your novena.`,
        icon: 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>🕯️</text></svg>',
        badge: 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>🕯️</text></svg>',
        tag: `novena-remind-${novenaId}`,
        data: { url: '/index.html' }
    });
    
    notificationTimers.delete(notifId);
}

self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil(
        clients.matchAll({ type: 'window' }).then(windowClients => {
            for (let i = 0; i < windowClients.length; i++) {
                const client = windowClients[i];
                if (client.url === '/' && 'focus' in client) {
                    return client.focus();
                }
            }
            if (clients.openWindow) {
                return clients.openWindow('/');
            }
        })
    );
});
