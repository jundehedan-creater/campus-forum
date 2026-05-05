const express = require('express')
const session = require('express-session')
const Database = require('better-sqlite3')
const path = require('path')
const fs = require('fs')

const app = express()
const PORT = process.env.PORT || 3000

// ===== 数据库初始化 =====
const dbFile = path.join(__dirname, 'data', 'forum.db')
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true })
const db = new Database(dbFile)

db.pragma('journal_mode = WAL')

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    studentId TEXT UNIQUE NOT NULL,
    nickname TEXT NOT NULL,
    password TEXT NOT NULL,
    college TEXT,
    grade TEXT,
    avatarUrl TEXT DEFAULT '',
    isAdmin INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    section TEXT NOT NULL,
    images TEXT DEFAULT '[]',
    isAnonymous INTEGER DEFAULT 0,
    authorId INTEGER NOT NULL,
    authorName TEXT,
    authorAvatar TEXT DEFAULT '',
    isPinned INTEGER DEFAULT 0,
    commentCount INTEGER DEFAULT 0,
    likeCount INTEGER DEFAULT 0,
    status TEXT DEFAULT 'normal',
    createdAt TEXT DEFAULT (datetime('now','localtime')),
    updatedAt TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    postId INTEGER NOT NULL,
    content TEXT NOT NULL,
    authorId INTEGER,
    authorName TEXT,
    authorAvatar TEXT DEFAULT '',
    parentId INTEGER DEFAULT NULL,
    replyTo INTEGER DEFAULT NULL,
    replyToName TEXT DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS likes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    postId INTEGER NOT NULL,
    userId INTEGER NOT NULL,
    createdAt TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    postId INTEGER NOT NULL,
    reporterId INTEGER,
    reason TEXT,
    status TEXT DEFAULT 'pending',
    createdAt TEXT DEFAULT (datetime('now','localtime'))
  );
`)

// 创建默认管理员
const adminExists = db.prepare('SELECT id FROM users WHERE studentId = ?').get('admin')
if (!adminExists) {
  db.prepare('INSERT INTO users (studentId, nickname, password, college, grade, isAdmin) VALUES (?, ?, ?, ?, ?, ?)').run(
    'admin', '管理员', 'admin123', '管理员', '教职工', 1
  )
  console.log('默认管理员已创建：admin / admin123')
}

// ===== 中间件配置 =====
app.set('view engine', 'ejs')
app.use(express.static('public'))
app.use(express.urlencoded({ extended: true }))
app.use(express.json())
app.use(session({
  secret: 'campus-forum-secret-key-2024',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 }
}))

// ===== 工具函数 =====
function formatTime(dateStr) {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  const now = Date.now()
  const diff = now - d.getTime()
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return Math.floor(diff / 60000) + '分钟前'
  if (diff < 86400000) return Math.floor(diff / 3600000) + '小时前'
  if (diff < 2592000000) return Math.floor(diff / 86400000) + '天前'
  const m = (d.getMonth() + 1).toString().padStart(2, '0')
  const day = d.getDate().toString().padStart(2, '0')
  return m + '-' + day
}

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.redirect('/login')
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId)
  if (!user) { req.session.destroy(); return res.redirect('/login') }
  req.currentUser = user
  next()
}

const SECTIONS = ['学习交流', '二手交易', '失物招领', '校园生活', '树洞']

// ===== 路由：首页 =====
app.get('/', (req, res) => {
  const section = req.query.section || ''
  const page = parseInt(req.query.page) || 1
  const pageSize = 20
  const offset = (page - 1) * pageSize

  let posts, total
  if (section) {
    posts = db.prepare('SELECT * FROM posts WHERE section = ? AND status = ? ORDER BY isPinned DESC, createdAt DESC LIMIT ? OFFSET ?').all(section, 'normal', pageSize, offset)
    total = db.prepare('SELECT COUNT(*) as c FROM posts WHERE section = ? AND status = ?').get(section, 'normal').c
  } else {
    posts = db.prepare('SELECT * FROM posts WHERE status = ? ORDER BY isPinned DESC, createdAt DESC LIMIT ? OFFSET ?').all('normal', pageSize, offset)
    total = db.prepare('SELECT COUNT(*) as c FROM posts WHERE status = ?').get('normal').c
  }

  const user = req.session.userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId) : null
  res.render('index', { posts, sections: SECTIONS, currentSection: section, page, totalPages: Math.ceil(total / pageSize), user, formatTime })
})

// ===== 路由：登录/注册 =====
app.get('/login', (req, res) => {
  if (req.session.userId) return res.redirect('/')
  res.render('login', { error: null, registered: req.query.registered === 'true' })
})

app.post('/login', (req, res) => {
  const { studentId, password } = req.body
  const user = db.prepare('SELECT * FROM users WHERE studentId = ?').get(studentId)
  if (!user) return res.render('login', { error: '学号未注册', registered: false })
  if (user.password !== password) return res.render('login', { error: '密码错误', registered: false })
  req.session.userId = user.id
  req.session.save(() => res.redirect('/'))
})

app.get('/register', (req, res) => {
  if (req.session.userId) return res.redirect('/')
  res.render('register', { error: null })
})

app.post('/register', (req, res) => {
  const { studentId, nickname, password, confirmPassword, college, grade } = req.body
  if (!studentId || !nickname || !password || !college || !grade)
    return res.render('register', { error: '请填写完整信息' })
  if (password.length < 6) return res.render('register', { error: '密码至少6位' })
  if (password !== confirmPassword) return res.render('register', { error: '两次密码不一致' })

  const existing = db.prepare('SELECT id FROM users WHERE studentId = ?').get(studentId)
  if (existing) return res.render('register', { error: '该学号已注册' })

  db.prepare('INSERT INTO users (studentId, nickname, password, college, grade) VALUES (?, ?, ?, ?, ?)').run(studentId, nickname, password, college, grade)
  res.redirect('/login?registered=true')
})

app.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'))
})

// ===== 路由：发帖 =====
app.get('/posts/create', requireAuth, (req, res) => {
  res.render('create-post', { user: req.currentUser, sections: SECTIONS, error: null })
})

app.post('/posts/create', requireAuth, (req, res) => {
  const { title, content, section, isAnonymous } = req.body
  if (!title || !content || !section) return res.render('create-post', { user: req.currentUser, sections: SECTIONS, error: '请填写完整信息' })
  if (title.length > 50) return res.render('create-post', { user: req.currentUser, sections: SECTIONS, error: '标题不超过50字' })
  if (content.length > 2000) return res.render('create-post', { user: req.currentUser, sections: SECTIONS, error: '正文不超过2000字' })

  const authorName = isAnonymous ? '匿名用户' : req.currentUser.nickname
  const result = db.prepare('INSERT INTO posts (title, content, section, isAnonymous, authorId, authorName, authorAvatar) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    title, content, section, isAnonymous ? 1 : 0, req.currentUser.id, authorName, req.currentUser.avatarUrl || ''
  )
  res.redirect('/posts/' + result.lastInsertRowid)
})

// ===== 路由：帖子详情 =====
app.get('/posts/:id', (req, res) => {
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id)
  if (!post) return res.redirect('/')

  const user = req.session.userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId) : null
  const isLiked = user ? db.prepare('SELECT id FROM likes WHERE postId = ? AND userId = ?').get(post.id, user.id) : false

  const allComments = db.prepare('SELECT * FROM comments WHERE postId = ? ORDER BY createdAt ASC').all(post.id)
  const topComments = allComments.filter(c => !c.parentId)
  const replies = allComments.filter(c => c.parentId)

  const comments = topComments.map(c => ({
    ...c,
    replies: replies.filter(r => r.parentId === c.id)
  }))

  res.render('post-detail', { post, user, isLiked, comments, formatTime })
})

// ===== 路由：点赞 =====
app.post('/posts/:id/like', requireAuth, (req, res) => {
  const postId = req.params.id
  const existing = db.prepare('SELECT id FROM likes WHERE postId = ? AND userId = ?').get(postId, req.currentUser.id)
  if (existing) {
    db.prepare('DELETE FROM likes WHERE id = ?').run(existing.id)
    db.prepare('UPDATE posts SET likeCount = likeCount - 1 WHERE id = ?').run(postId)
  } else {
    db.prepare('INSERT INTO likes (postId, userId) VALUES (?, ?)').run(postId, req.currentUser.id)
    db.prepare('UPDATE posts SET likeCount = likeCount + 1 WHERE id = ?').run(postId)
  }
  res.redirect('/posts/' + postId)
})

// ===== 路由：评论 =====
app.post('/posts/:id/comment', requireAuth, (req, res) => {
  const postId = req.params.id
  const { content, parentId } = req.body
  if (!content || content.length > 500) return res.redirect('/posts/' + postId)

  let replyTo = null, replyToName = ''
  if (parentId) {
    const parent = db.prepare('SELECT * FROM comments WHERE id = ?').get(parentId)
    if (parent) { replyTo = parent.authorId; replyToName = parent.authorName }
  }

  db.prepare('INSERT INTO comments (postId, content, authorId, authorName, authorAvatar, parentId, replyTo, replyToName) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    postId, content, req.currentUser.id, req.currentUser.nickname, req.currentUser.avatarUrl || '',
    parentId || null, replyTo, replyToName
  )

  if (!parentId) {
    const count = db.prepare('SELECT COUNT(*) as c FROM comments WHERE postId = ? AND parentId IS NULL').get(postId).c
    db.prepare('UPDATE posts SET commentCount = ? WHERE id = ?').run(count, postId)
  }
  res.redirect('/posts/' + postId)
})

// ===== 路由：举报 =====
app.post('/posts/:id/report', (req, res) => {
  const { reason } = req.body
  if (reason) {
    const reporterId = req.session.userId || null
    db.prepare('INSERT INTO reports (postId, reporterId, reason) VALUES (?, ?, ?)').run(req.params.id, reporterId, reason)
  }
  res.redirect('/posts/' + req.params.id)
})

// ===== 路由：搜索 =====
app.get('/search', (req, res) => {
  const user = req.session.userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId) : null
  const { keyword, type } = req.query

  if (type === 'myPosts' && user) {
    const posts = db.prepare('SELECT * FROM posts WHERE authorId = ? ORDER BY createdAt DESC').all(user.id)
    return res.render('search', { user, posts, keyword: '', total: posts.length, searched: true, pageTitle: '我的帖子', formatTime, sections: SECTIONS })
  }

  if (keyword) {
    const like = '%' + keyword.trim() + '%'
    const posts = db.prepare('SELECT * FROM posts WHERE status = ? AND (title LIKE ? OR content LIKE ?) ORDER BY createdAt DESC').all('normal', like, like)
    return res.render('search', { user, posts, keyword, total: posts.length, searched: true, pageTitle: null, formatTime, sections: SECTIONS })
  }

  res.render('search', { user, posts: [], keyword: '', total: 0, searched: false, pageTitle: null, formatTime, sections: SECTIONS })
})

// ===== 路由：个人主页 =====
app.get('/profile', requireAuth, (req, res) => {
  const user = req.currentUser
  const postCount = db.prepare('SELECT COUNT(*) as c FROM posts WHERE authorId = ?').get(user.id).c
  const commentCount = db.prepare('SELECT COUNT(*) as c FROM comments WHERE authorId = ?').get(user.id).c
  const likeCount = db.prepare('SELECT COUNT(*) as c FROM likes WHERE userId = ?').get(user.id).c
  res.render('profile', { user, postCount, commentCount, likeCount })
})

// ===== 路由：管理后台 =====
app.get('/admin', requireAuth, (req, res) => {
  if (!req.currentUser.isAdmin) return res.redirect('/')
  res.render('admin', { user: req.currentUser, needVerify: !req.query.verified, error: req.query.error, posts: db.prepare('SELECT * FROM posts ORDER BY createdAt DESC LIMIT 50').all() })
})

app.post('/admin/verify', requireAuth, (req, res) => {
  if (!req.currentUser.isAdmin) return res.redirect('/')
  if (req.body.password === 'admin888') return res.redirect('/admin?verified=true')
  res.redirect('/admin?error=密码错误')
})

app.post('/admin/pin/:id', requireAuth, (req, res) => {
  if (!req.currentUser.isAdmin) return res.redirect('/')
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id)
  if (post) db.prepare('UPDATE posts SET isPinned = ? WHERE id = ?').run(post.isPinned ? 0 : 1, post.id)
  res.redirect('/admin?verified=true')
})

app.post('/admin/delete/:id', requireAuth, (req, res) => {
  if (!req.currentUser.isAdmin) return res.redirect('/')
  db.prepare('DELETE FROM posts WHERE id = ?').run(req.params.id)
  db.prepare('DELETE FROM comments WHERE postId = ?').run(req.params.id)
  db.prepare('DELETE FROM likes WHERE postId = ?').run(req.params.id)
  res.redirect('/admin?verified=true')
})

app.post('/admin/deleteComment/:id', requireAuth, (req, res) => {
  if (!req.currentUser.isAdmin) return res.redirect('/')
  const comment = db.prepare('SELECT * FROM comments WHERE id = ?').get(req.params.id)
  if (comment) {
    db.prepare('DELETE FROM comments WHERE id = ? OR parentId = ?').run(req.params.id, req.params.id)
    const count = db.prepare('SELECT COUNT(*) as c FROM comments WHERE postId = ? AND parentId IS NULL').get(comment.postId).c
    db.prepare('UPDATE posts SET commentCount = ? WHERE id = ?').run(count, comment.postId)
  }
  res.redirect('/admin?verified=true')
})

app.get('/admin/deleteComment/:id', requireAuth, (req, res) => {
  if (!req.currentUser.isAdmin) return res.redirect('/')
  const comment = db.prepare('SELECT * FROM comments WHERE id = ?').get(req.params.id)
  if (comment) {
    db.prepare('DELETE FROM comments WHERE id = ? OR parentId = ?').run(req.params.id, req.params.id)
    const count = db.prepare('SELECT COUNT(*) as c FROM comments WHERE postId = ? AND parentId IS NULL').get(comment.postId).c
    db.prepare('UPDATE posts SET commentCount = ? WHERE id = ?').run(count, comment.postId)
  }
  res.redirect('/admin?verified=true')
})

// ===== 启动 =====
app.listen(PORT, '0.0.0.0', () => {
  console.log('✅ 校园论坛已启动！')
  console.log('  本地访问: http://localhost:' + PORT)
  console.log('  局域网访问: http://你的IP:' + PORT)
})
