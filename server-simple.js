const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ============================================
// 🔐 إعدادات Authentication
// ============================================

// المستخدمين المسموح لهم
const USERS = [
    {
        username: 'admin',
        // Password: admin123 (مشفر بـ SHA256)
        passwordHash: '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9'
    }
];

// Secret key للـ tokens
const SECRET_KEY = 'your-secret-key-change-this-' + Date.now();

// Sessions مؤقتة
const activeSessions = new Map();

/**
 * Hash password بـ SHA256
 */
function hashPassword(password) {
    return crypto.createHash('sha256').update(password).digest('hex');
}

/**
 * Generate random token
 */
function generateToken() {
    return crypto.randomBytes(32).toString('hex');
}

// ============================================
// 🗄️ وظائف معالجة البيانات
// ============================================

const DATA_FILE = path.join(__dirname, 'data.json');
const BACKUP_DIR = path.join(__dirname, 'backups');

if (!fs.existsSync(BACKUP_DIR)) {
    try {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
        console.log('✓ تم إنشاء مجلد النسخ الاحتياطية');
    } catch (err) {
        console.error('⚠️ تعذر إنشاء مجلد النسخ الاحتياطية:', err.message);
    }
}

function ensureDataFileExists() {
    if (!fs.existsSync(DATA_FILE)) {
        const initialData = {
            cars: [],
            transactions: [],
            bookingsHistory: [],
            metadata: {
                version: '8.0.0',
                createdAt: new Date().toISOString(),
                lastModified: new Date().toISOString()
            }
        };
        
        try {
            fs.writeFileSync(DATA_FILE, JSON.stringify(initialData, null, 2), 'utf8');
            console.log('✓ تم إنشاء ملف البيانات الافتراضي');
            return initialData;
        } catch (err) {
            console.error('❌ فشل إنشاء ملف البيانات:', err.message);
            throw err;
        }
    }
}

function readDataFile() {
    try {
        ensureDataFileExists();
        const rawData = fs.readFileSync(DATA_FILE, 'utf8');
        const data = JSON.parse(rawData);
        
        if (!data.cars) data.cars = [];
        if (!data.transactions) data.transactions = [];
        if (!data.bookingsHistory) data.bookingsHistory = [];
        if (!data.metadata) {
            data.metadata = {
                version: '8.0.0',
                createdAt: new Date().toISOString(),
                lastModified: new Date().toISOString()
            };
        }
        
        return data;
    } catch (err) {
        console.error('❌ خطأ في قراءة ملف البيانات:', err.message);
        return {
            cars: [],
            transactions: [],
            bookingsHistory: [],
            metadata: {
                version: '8.0.0',
                error: err.message
            }
        };
    }
}

function writeDataFile(data) {
    try {
        if (!data || typeof data !== 'object') {
            throw new Error('البيانات غير صالحة');
        }
        
        if (!data.metadata) data.metadata = {};
        data.metadata.lastModified = new Date().toISOString();
        
        createBackup();
        
        fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
        
        return { success: true };
    } catch (err) {
        console.error('❌ خطأ في كتابة ملف البيانات:', err.message);
        throw err;
    }
}

function createBackup() {
    try {
        if (!fs.existsSync(DATA_FILE)) return;
        
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupFile = path.join(BACKUP_DIR, `data-backup-${timestamp}.json`);
        
        fs.copyFileSync(DATA_FILE, backupFile);
        cleanOldBackups();
    } catch (err) {
        console.error('⚠️ تعذر إنشاء نسخة احتياطية:', err.message);
    }
}

function cleanOldBackups() {
    try {
        const backupFiles = fs.readdirSync(BACKUP_DIR)
            .filter(file => file.startsWith('data-backup-') && file.endsWith('.json'))
            .map(file => ({
                name: file,
                path: path.join(BACKUP_DIR, file),
                time: fs.statSync(path.join(BACKUP_DIR, file)).mtime.getTime()
            }))
            .sort((a, b) => b.time - a.time);
        
        if (backupFiles.length > 10) {
            backupFiles.slice(10).forEach(file => {
                fs.unlinkSync(file.path);
            });
        }
    } catch (err) {
        console.error('⚠️ تعذر تنظيف النسخ الاحتياطية:', err.message);
    }
}

function sanitizeInput(str) {
    if (typeof str !== 'string') return str;
    return str
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;')
        .replace(/\//g, '&#x2F;');
}

function sanitizeObject(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    
    const sanitized = Array.isArray(obj) ? [] : {};
    
    for (const key in obj) {
        if (obj.hasOwnProperty(key)) {
            const value = obj[key];
            
            if (typeof value === 'string') {
                sanitized[key] = sanitizeInput(value);
            } else if (typeof value === 'object' && value !== null) {
                sanitized[key] = sanitizeObject(value);
            } else {
                sanitized[key] = value;
            }
        }
    }
    
    return sanitized;
}

// ============================================
// 🌐 HTTP Server
// ============================================

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

function getContentType(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    return MIME_TYPES[ext] || 'application/octet-stream';
}

function parseBody(req, callback) {
    let body = '';
    req.on('data', chunk => {
        body += chunk.toString();
    });
    req.on('end', () => {
        try {
            callback(null, JSON.parse(body));
        } catch (err) {
            callback(err, null);
        }
    });
}

const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = url.pathname;
    
    // CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    
    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }
    
    // ============================================
    // Route: Root - Redirect to login or serve index
    // ============================================
    if (pathname === '/') {
        const authHeader = req.headers['authorization'];
        const token = authHeader ? authHeader.replace('Bearer ', '') : null;
        
        if (token && activeSessions.has(token)) {
            // Authenticated - serve index.html
            const filePath = path.join(__dirname, 'index.html');
            fs.readFile(filePath, (err, content) => {
                if (err) {
                    res.writeHead(404);
                    res.end('File not found');
                } else {
                    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                    res.end(content);
                }
            });
        } else {
            // Not authenticated - redirect to login
            res.writeHead(302, { 'Location': '/login.html' });
            res.end();
        }
        return;
    }
    
    // ============================================
    // Route: Login page
    // ============================================
    if (pathname === '/login.html') {
        const filePath = path.join(__dirname, 'login.html');
        fs.readFile(filePath, (err, content) => {
            if (err) {
                res.writeHead(404);
                res.end('File not found');
            } else {
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(content);
            }
        });
        return;
    }
    
    // ============================================
    // Route: Static files (CSS, JS, etc.)
    // ============================================
    if (pathname.match(/\.(css|js|png|jpg|gif|svg|ico)$/)) {
        const filePath = path.join(__dirname, pathname);
        fs.readFile(filePath, (err, content) => {
            if (err) {
                res.writeHead(404);
                res.end('File not found');
            } else {
                res.writeHead(200, { 'Content-Type': getContentType(filePath) });
                res.end(content);
            }
        });
        return;
    }
    
    // ============================================
    // API: Login
    // ============================================
    if (pathname === '/api/login' && req.method === 'POST') {
        parseBody(req, (err, body) => {
            if (err) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, message: 'Invalid request' }));
                return;
            }
            
            const { username, password, rememberMe } = body;
            
            if (!username || !password) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    success: false,
                    message: 'يرجى إدخال اسم المستخدم وكلمة المرور'
                }));
                return;
            }
            
            // Find user
            const user = USERS.find(u => u.username === username);
            
            if (!user) {
                res.writeHead(401, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    success: false,
                    message: 'اسم المستخدم أو كلمة المرور غير صحيحة'
                }));
                return;
            }
            
            // Check password
            const passwordHash = hashPassword(password);
            
            if (passwordHash !== user.passwordHash) {
                res.writeHead(401, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    success: false,
                    message: 'اسم المستخدم أو كلمة المرور غير صحيحة'
                }));
                return;
            }
            
            // Generate token
            const token = generateToken();
            
            // Save session
            activeSessions.set(token, {
                username: user.username,
                loginTime: Date.now(),
                lastActivity: Date.now(),
                rememberMe: rememberMe || false
            });
            
            console.log(`✓ تسجيل دخول ناجح: ${username}`);
            
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                success: true,
                message: 'تم تسجيل الدخول بنجاح',
                token: token,
                username: user.username
            }));
        });
        return;
    }
    
    // ============================================
    // API: Logout
    // ============================================
    if (pathname === '/api/logout' && req.method === 'POST') {
        const authHeader = req.headers['authorization'];
        const token = authHeader ? authHeader.replace('Bearer ', '') : null;
        
        if (token && activeSessions.has(token)) {
            const session = activeSessions.get(token);
            console.log(`✓ تسجيل خروج: ${session.username}`);
            activeSessions.delete(token);
        }
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            success: true,
            message: 'تم تسجيل الخروج بنجاح'
        }));
        return;
    }
    
    // ============================================
    // API: Check auth
    // ============================================
    if (pathname === '/api/check-auth' && req.method === 'GET') {
        const authHeader = req.headers['authorization'];
        const token = authHeader ? authHeader.replace('Bearer ', '') : null;
        
        if (token && activeSessions.has(token)) {
            const session = activeSessions.get(token);
            session.lastActivity = Date.now();
            
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                authenticated: true,
                username: session.username
            }));
        } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                authenticated: false
            }));
        }
        return;
    }
    
    // ============================================
    // API: Get data (protected)
    // ============================================
    if (pathname === '/api/data' && req.method === 'GET') {
        const authHeader = req.headers['authorization'];
        const token = authHeader ? authHeader.replace('Bearer ', '') : null;
        
        if (!token || !activeSessions.has(token)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ 
                success: false, 
                message: 'غير مصرح - يجب تسجيل الدخول أولاً',
                redirectTo: '/login.html'
            }));
            return;
        }
        
        try {
            const data = readDataFile();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(data));
        } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ 
                success: false, 
                message: 'فشل جلب البيانات',
                error: err.message 
            }));
        }
        return;
    }
    
    // ============================================
    // API: Update data (protected)
    // ============================================
    if (pathname === '/api/update' && req.method === 'POST') {
        const authHeader = req.headers['authorization'];
        const token = authHeader ? authHeader.replace('Bearer ', '') : null;
        
        if (!token || !activeSessions.has(token)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ 
                success: false, 
                message: 'غير مصرح - يجب تسجيل الدخول أولاً',
                redirectTo: '/login.html'
            }));
            return;
        }
        
        parseBody(req, (err, body) => {
            if (err) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ success: false, message: 'Invalid request' }));
                return;
            }
            
            try {
                const sanitizedData = sanitizeObject(body);
                
                if (!sanitizedData.cars || !Array.isArray(sanitizedData.cars)) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({
                        success: false,
                        message: 'البيانات غير صالحة: cars يجب أن يكون مصفوفة'
                    }));
                    return;
                }
                
                if (!sanitizedData.transactions || !Array.isArray(sanitizedData.transactions)) {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({
                        success: false,
                        message: 'البيانات غير صالحة: transactions يجب أن يكون مصفوفة'
                    }));
                    return;
                }
                
                writeDataFile(sanitizedData);
                
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ 
                    success: true, 
                    message: 'تم حفظ البيانات بنجاح',
                    timestamp: new Date().toISOString()
                }));
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ 
                    success: false, 
                    message: 'فشل حفظ البيانات',
                    error: err.message 
                }));
            }
        });
        return;
    }
    
    // ============================================
    // API: Health check
    // ============================================
    if (pathname === '/api/health' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            status: 'ok',
            timestamp: new Date().toISOString(),
            uptime: process.uptime(),
            activeSessions: activeSessions.size
        }));
        return;
    }
    
    // ============================================
    // 404 Not Found
    // ============================================
    res.writeHead(404);
    res.end('Not Found');
});

// ============================================
// 🧹 تنظيف الـ Sessions المنتهية
// ============================================

setInterval(() => {
    const now = Date.now();
    const SESSION_TIMEOUT = 24 * 60 * 60 * 1000; // 24 ساعة
    
    for (const [token, session] of activeSessions.entries()) {
        if (!session.rememberMe && (now - session.lastActivity) > SESSION_TIMEOUT) {
            console.log(`⏱️ انتهت صلاحية جلسة: ${session.username}`);
            activeSessions.delete(token);
        }
    }
}, 60 * 60 * 1000); // كل ساعة

// ============================================
// 🚀 تشغيل السيرفر
// ============================================

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

server.listen(PORT, HOST, () => {
    console.log('');
    console.log('╔════════════════════════════════════════╗');
    console.log('║   🚗 نظام إدارة تأجير السيارات      ║');
    console.log('║   🔐 مع نظام Authentication          ║');
    console.log('╚════════════════════════════════════════╝');
    console.log('');
    console.log('✓ السيرفر يعمل بنجاح!');
    console.log('');
    console.log(`→ Local:   http://localhost:${PORT}`);
    console.log(`→ Login:   http://localhost:${PORT}/login.html`);
    console.log('');
    console.log('🔐 المستخدم الافتراضي:');
    console.log('   Username: admin');
    console.log('   Password: admin123');
    console.log('');
    console.log('⚠️  غيّر Username و Password في server-simple.js!');
    console.log('');
    console.log('اضغط Ctrl+C لإيقاف السيرفر');
    console.log('');
    
    ensureDataFileExists();
});

process.on('SIGINT', () => {
    console.log('');
    console.log('🛑 جاري إيقاف السيرفر بأمان...');
    
    try {
        createBackup();
        console.log('✓ تم حفظ نسخة احتياطية نهائية');
    } catch (err) {
        console.error('⚠️ تعذر حفظ النسخة الاحتياطية النهائية');
    }
    
    process.exit(0);
});
