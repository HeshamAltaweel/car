const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

console.log('🚀 بدء تشغيل السيرفر...\n');

// ============================================
// 🔐 إعدادات Authentication
// ============================================

const USERS = [
    {
        username: 'admin',
        password: 'admin123' // سنقوم بتشفيره عند المقارنة
    }
];

const activeSessions = new Map();

function hashPassword(password) {
    return crypto.createHash('sha256').update(password).digest('hex');
}

function generateToken() {
    return crypto.randomBytes(32).toString('hex');
}

// ============================================
// 🗄️ إدارة البيانات
// ============================================

const DATA_FILE = path.join(__dirname, 'data.json');
const BACKUP_DIR = path.join(__dirname, 'backups');

if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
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
        fs.writeFileSync(DATA_FILE, JSON.stringify(initialData, null, 2), 'utf8');
        console.log('✓ تم إنشاء ملف البيانات');
    }
}

function readDataFile() {
    try {
        ensureDataFileExists();
        const rawData = fs.readFileSync(DATA_FILE, 'utf8');
        return JSON.parse(rawData);
    } catch (err) {
        console.error('❌ خطأ في قراءة البيانات:', err.message);
        return { cars: [], transactions: [], bookingsHistory: [], metadata: {} };
    }
}

function writeDataFile(data) {
    try {
        if (!data.metadata) data.metadata = {};
        data.metadata.lastModified = new Date().toISOString();
        
        // نسخة احتياطية
        if (fs.existsSync(DATA_FILE)) {
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const backupFile = path.join(BACKUP_DIR, `backup-${timestamp}.json`);
            fs.copyFileSync(DATA_FILE, backupFile);
        }
        
        fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
        return { success: true };
    } catch (err) {
        console.error('❌ خطأ في حفظ البيانات:', err.message);
        throw err;
    }
}

// ============================================
// 🌐 HTTP Server
// ============================================

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8'
};

function sendJSON(res, statusCode, data) {
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
}

function sendFile(res, filePath) {
    fs.readFile(filePath, (err, content) => {
        if (err) {
            res.writeHead(404);
            res.end('File not found');
        } else {
            const ext = path.extname(filePath);
            const contentType = MIME_TYPES[ext] || 'application/octet-stream';
            res.writeHead(200, { 'Content-Type': contentType });
            res.end(content);
        }
    });
}

function parseBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', chunk => body += chunk.toString());
        req.on('end', () => {
            try {
                resolve(body ? JSON.parse(body) : {});
            } catch (err) {
                reject(err);
            }
        });
        req.on('error', reject);
    });
}

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = url.pathname;
    const method = req.method;
    
    console.log(`${method} ${pathname}`);
    
    // CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    
    if (method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }
    
    // ============================================
    // Root - Serve index.html (auth checked by auth.js)
    // ============================================
    if (pathname === '/' && method === 'GET') {
        // Just serve index.html - auth.js will handle redirect if not authenticated
        sendFile(res, path.join(__dirname, 'index.html'));
        return;
    }
    
    // ============================================
    // Static files
    // ============================================
    if (method === 'GET' && pathname.match(/\.(html|css|js)$/)) {
        sendFile(res, path.join(__dirname, pathname));
        return;
    }
    
    // ============================================
    // API: Login
    // ============================================
    if (pathname === '/api/login' && method === 'POST') {
        try {
            const body = await parseBody(req);
            const { username, password } = body;
            
            console.log('محاولة تسجيل دخول:', username);
            
            if (!username || !password) {
                sendJSON(res, 400, {
                    success: false,
                    message: 'يرجى إدخال اسم المستخدم وكلمة المرور'
                });
                return;
            }
            
            // البحث عن المستخدم
            const user = USERS.find(u => u.username === username);
            
            if (!user || user.password !== password) {
                console.log('❌ فشل تسجيل الدخول:', username);
                sendJSON(res, 401, {
                    success: false,
                    message: 'اسم المستخدم أو كلمة المرور غير صحيحة'
                });
                return;
            }
            
            // إنشاء token
            const token = generateToken();
            activeSessions.set(token, {
                username: user.username,
                loginTime: Date.now(),
                lastActivity: Date.now()
            });
            
            console.log('✅ تسجيل دخول ناجح:', username);
            
            sendJSON(res, 200, {
                success: true,
                message: 'تم تسجيل الدخول بنجاح',
                token: token,
                username: user.username
            });
        } catch (err) {
            console.error('❌ خطأ في تسجيل الدخول:', err);
            sendJSON(res, 500, {
                success: false,
                message: 'حدث خطأ في السيرفر'
            });
        }
        return;
    }
    
    // ============================================
    // API: Logout
    // ============================================
    if (pathname === '/api/logout' && method === 'POST') {
        const authHeader = req.headers['authorization'];
        const token = authHeader ? authHeader.replace('Bearer ', '') : null;
        
        if (token && activeSessions.has(token)) {
            const session = activeSessions.get(token);
            console.log('✓ تسجيل خروج:', session.username);
            activeSessions.delete(token);
        }
        
        sendJSON(res, 200, {
            success: true,
            message: 'تم تسجيل الخروج بنجاح'
        });
        return;
    }
    
    // ============================================
    // API: Check auth
    // ============================================
    if (pathname === '/api/check-auth' && method === 'GET') {
        const authHeader = req.headers['authorization'];
        const token = authHeader ? authHeader.replace('Bearer ', '') : null;
        
        if (token && activeSessions.has(token)) {
            const session = activeSessions.get(token);
            session.lastActivity = Date.now();
            
            sendJSON(res, 200, {
                authenticated: true,
                username: session.username
            });
        } else {
            sendJSON(res, 200, {
                authenticated: false
            });
        }
        return;
    }
    
    // ============================================
    // API: Get data (protected)
    // ============================================
    if (pathname === '/api/data' && method === 'GET') {
        const authHeader = req.headers['authorization'];
        const token = authHeader ? authHeader.replace('Bearer ', '') : null;
        
        if (!token || !activeSessions.has(token)) {
            sendJSON(res, 401, {
                success: false,
                message: 'غير مصرح - يجب تسجيل الدخول'
            });
            return;
        }
        
        try {
            const data = readDataFile();
            sendJSON(res, 200, data);
        } catch (err) {
            sendJSON(res, 500, {
                success: false,
                message: 'فشل جلب البيانات'
            });
        }
        return;
    }
    
    // ============================================
    // API: Update data (protected)
    // ============================================
    if (pathname === '/api/update' && method === 'POST') {
        const authHeader = req.headers['authorization'];
        const token = authHeader ? authHeader.replace('Bearer ', '') : null;
        
        if (!token || !activeSessions.has(token)) {
            sendJSON(res, 401, {
                success: false,
                message: 'غير مصرح - يجب تسجيل الدخول'
            });
            return;
        }
        
        try {
            const body = await parseBody(req);
            writeDataFile(body);
            
            sendJSON(res, 200, {
                success: true,
                message: 'تم حفظ البيانات بنجاح'
            });
        } catch (err) {
            sendJSON(res, 500, {
                success: false,
                message: 'فشل حفظ البيانات'
            });
        }
        return;
    }
    
    // ============================================
    // API: Health
    // ============================================
    if (pathname === '/api/health' && method === 'GET') {
        sendJSON(res, 200, {
            status: 'ok',
            timestamp: new Date().toISOString(),
            sessions: activeSessions.size
        });
        return;
    }
    
    // ============================================
    // 404
    // ============================================
    res.writeHead(404);
    res.end('Not Found');
});

// ============================================
// 🚀 Start Server
// ============================================

const PORT = 3000;
const HOST = '0.0.0.0';

server.listen(PORT, HOST, () => {
    console.log('');
    console.log('╔════════════════════════════════════════╗');
    console.log('║   🚗 نظام إدارة تأجير السيارات      ║');
    console.log('║   🔐 مع نظام Authentication          ║');
    console.log('╚════════════════════════════════════════╝');
    console.log('');
    console.log('✅ السيرفر يعمل بنجاح!');
    console.log('');
    console.log('🌐 افتح المتصفح على:');
    console.log(`   → http://localhost:${PORT}`);
    console.log('');
    console.log('🔐 بيانات الدخول:');
    console.log('   👤 Username: admin');
    console.log('   🔑 Password: admin123');
    console.log('');
    console.log('📝 سيتم توجيهك تلقائياً لصفحة تسجيل الدخول');
    console.log('');
    console.log('⏹️  اضغط Ctrl+C لإيقاف السيرفر');
    console.log('');
    
    ensureDataFileExists();
});

process.on('SIGINT', () => {
    console.log('\n🛑 إيقاف السيرفر...');
    process.exit(0);
});
