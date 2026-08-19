/*
 * 私人全能剪贴板（Private Clipboard）—— 开源独立版 v1.0.0
 * 上海翔远工作室（Shanghai Xiangyuan Studio）MilesYang
 *
 * 说明：
 * - 本项目是从 TRAE-Toolbox 中独立剥离出来的开源版本，核心业务逻辑与工具箱版一致。
 * - 首启动会写入一条“欢迎示例”种子数据（含示例收藏目录），演示核心功能。
 */
const express = require('express')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const Database = require('better-sqlite3')

const APP_NAME = 'private_clipboard'
const APP_VERSION = '1.0.0'

const DATA_DIR = path.join(process.cwd(), 'data')
const UPLOAD_DIR = path.join(process.cwd(), 'uploads', APP_NAME)
const DB_PATH = process.env.PRIVATE_CLIPBOARD_DB_PATH || path.join(DATA_DIR, 'private_clipboard.db')
const PUBLIC_DIR = path.join(process.cwd(), 'public')
const UPLOAD_LIMIT_MB = 200

// 限时直通URL：有效期 3 天；分享链接面向第三方访问，请把 PUBLIC_BASE_URL 配成对外可达地址
const SHARE_TTL_MS = 3 * 24 * 3600 * 1000
const SHARE_EXPIRED_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>链接已失效</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#10162e;font-family:'PingFang SC','Microsoft YaHei',system-ui,sans-serif;">
  <div style="text-align:center;padding:40px 24px;">
    <div style="font-size:48px;line-height:1;margin-bottom:16px;">⏳</div>
    <div style="color:#e8ecff;font-size:18px;font-weight:600;line-height:1.8;">你的链接期限已经大于三天。无法访问。</div>
    <div style="color:#8f9ac8;font-size:13px;margin-top:12px;">请联系分享者重新生成限时直通URL。</div>
  </div>
</body>
</html>`
const renderShareExpired = (res) => {
  try {
    res.status(410)
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.send(SHARE_EXPIRED_HTML)
  } catch {}
}

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true })

// ===== 配置加载：config.json + 环境变量（config.json 已在 .gitignore 中排除） =====
const toPositiveInt = (value, fallback) => {
  const n = Number.parseInt(String(value == null ? '' : value), 10)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return n
}
const loadConfig = () => {
  const fromFile = {}
  try {
    const p = path.join(process.cwd(), 'config.json')
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'))
      if (parsed && typeof parsed === 'object') Object.assign(fromFile, parsed)
    }
  } catch {}
  const env = process.env
  const defaultPort = toPositiveInt(env.PORT || fromFile.port, 3000)
  return {
    username: String(env.PRIVATE_CLIPBOARD_USERNAME || fromFile.username || '').trim(),
    password: String(env.PRIVATE_CLIPBOARD_PASSWORD || fromFile.password || ''),
    authSecret: String(env.PRIVATE_CLIPBOARD_AUTH_SECRET || fromFile.auth_secret || 'change-me-please').trim(),
    publicBaseUrl: String(env.PUBLIC_BASE_URL || fromFile.public_base_url || `http://localhost:${defaultPort}`).trim(),
    port: defaultPort
  }
}
const CONFIG = loadConfig()
if (!CONFIG.authSecret || CONFIG.authSecret === 'change-me-please') {
  console.warn(`[${APP_NAME}] 警告：auth_secret 仍为默认占位值，请尽快在 config.json 中配置高强度随机密钥。`)
}

// ===== 数据库 =====
let db = null
const buildFolderCode = () => `fd_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`
const escapeLikeValue = (value) => String(value == null ? '' : value).replace(/[\\%_]/g, ch => `\\${ch}`)
const WELCOME_TEXT = [
  '🎉 欢迎使用私人全能剪贴板（Private Clipboard）',
  '',
  '这是一个开箱可用的自托管剪贴板：文字、图片、文件统统一键保存，支持收藏目录与限时直通分享链接。',
  '你可以随时删除这条示例数据。',
  '',
  '欢迎 Star 和 Fork，遇到问题欢迎提 Issue。'
].join('\n')

const ensureSchema = () => {
  if (!db) return
  db.exec(`
    CREATE TABLE IF NOT EXISTS clipboard_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      text_content TEXT,
      file_name TEXT,
      file_mime TEXT,
      file_size INTEGER,
      file_path TEXT,
      group_id INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS clipboard_folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS clipboard_share_links (
      token TEXT PRIMARY KEY,
      item_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS clipboard_meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_clipboard_items_created_at ON clipboard_items(created_at);
    CREATE INDEX IF NOT EXISTS idx_clipboard_folders_sort_order ON clipboard_folders(sort_order, id);
    CREATE INDEX IF NOT EXISTS idx_clipboard_share_links_item_id ON clipboard_share_links(item_id);
  `)
  const cols = db.prepare('PRAGMA table_info(clipboard_items)').all()
  const hasGroup = cols.some(c => c.name === 'group_id')
  if (!hasGroup) db.exec('ALTER TABLE clipboard_items ADD COLUMN group_id INTEGER')
  const hasFavoriteFolderCode = cols.some(c => c.name === 'favorite_folder_code')
  if (!hasFavoriteFolderCode) db.exec('ALTER TABLE clipboard_items ADD COLUMN favorite_folder_code TEXT')
  const hasFavoriteNote = cols.some(c => c.name === 'favorite_note')
  if (!hasFavoriteNote) db.exec(`ALTER TABLE clipboard_items ADD COLUMN favorite_note TEXT`)
  const hasFavoritedAt = cols.some(c => c.name === 'favorited_at')
  if (!hasFavoritedAt) db.exec('ALTER TABLE clipboard_items ADD COLUMN favorited_at INTEGER')
  db.exec('CREATE INDEX IF NOT EXISTS idx_clipboard_items_favorite_folder_code ON clipboard_items(favorite_folder_code)')
  db.exec('CREATE INDEX IF NOT EXISTS idx_clipboard_items_favorited_at ON clipboard_items(favorited_at)')
}

// 首启动种子数据：仅当从未播种过时写入一次（删除后不会重新生成）
const seedOnce = () => {
  if (!db) return
  try {
    const seeded = db.prepare("SELECT value FROM clipboard_meta WHERE key = 'v1.seeded'").get()
    if (seeded && seeded.value === '1') return
    const now = Date.now()
    const folderCode = buildFolderCode()
    db.prepare('INSERT INTO clipboard_folders (code, name, sort_order, created_at) VALUES (?, ?, ?, ?)').run(folderCode, '欢迎示例', 1, now)
    const info = db.prepare('INSERT INTO clipboard_items (type, text_content, created_at) VALUES (?, ?, ?)').run('text', WELCOME_TEXT, now)
    db.prepare('UPDATE clipboard_items SET favorite_folder_code = ?, favorite_note = ?, favorited_at = ? WHERE id = ?')
      .run(folderCode, '这是一条种子数据，用来演示“收藏目录”功能，可随时删除', now, Number(info.lastInsertRowid))
    db.prepare("INSERT INTO clipboard_meta (key, value) VALUES ('v1.seeded', '1')").run()
    console.log(`[${APP_NAME}] 已写入 v1.0 欢迎示例种子数据。`)
  } catch {}
}

const getDb = () => {
  if (db) {
    ensureSchema()
    return db
  }
  db = new Database(DB_PATH)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('busy_timeout = 4000')
  ensureSchema()
  seedOnce()
  return db
}

const normalizeName = (name) => {
  const base = path.basename(String(name || '').replace(/\0/g, ''))
  return base || 'file'
}

const extFromMime = (mime) => {
  const m = String(mime || '').toLowerCase()
  if (m === 'image/png') return '.png'
  if (m === 'image/jpeg') return '.jpg'
  if (m === 'image/jpg') return '.jpg'
  if (m === 'image/webp') return '.webp'
  if (m === 'image/gif') return '.gif'
  if (m === 'image/bmp') return '.bmp'
  if (m === 'image/svg+xml') return '.svg'
  return ''
}

const saveFile = (raw, name, mime) => {
  const safe = normalizeName(name)
  let ext = path.extname(safe)
  if (!ext) ext = extFromMime(mime)
  const stamp = Date.now()
  const rand = crypto.randomBytes(6).toString('hex')
  const fileName = `${stamp}-${rand}${ext}`
  const rel = path.join('uploads', APP_NAME, fileName)
  const abs = path.join(process.cwd(), rel)
  fs.writeFileSync(abs, raw)
  const size = raw.length
  return { rel, fileName: safe, size }
}

const formatRow = (row) => {
  const url = row && row.id && row.file_path ? `/api/${APP_NAME}/file/${row.id}` : ''
  return {
    id: row.id,
    type: row.type,
    text_content: row.text_content || '',
    file_name: row.file_name || '',
    file_mime: row.file_mime || '',
    file_size: row.file_size || 0,
    file_url: url,
    favorite_folder_code: row.favorite_folder_code || null,
    favorite_folder_name: row.favorite_folder_name || '',
    favorite_note: row.favorite_note || '',
    favorited_at: row.favorited_at || 0,
    created_at: row.created_at
  }
}

const buildListQueryParts = (query) => {
  const filters = []
  const params = []
  const view = String((query && query.view) || 'all').trim() === 'favorites' ? 'favorites' : 'all'
  const type = String((query && query.type) || 'all').trim()
  const keyword = String((query && query.keyword) || '').trim()
  const folderCode = String((query && query.folder_code) || 'all').trim()

  if (view === 'favorites') filters.push('i.favorite_folder_code IS NOT NULL')
  if (view === 'favorites' && folderCode && folderCode !== 'all') {
    filters.push('i.favorite_folder_code = ?')
    params.push(folderCode)
  }
  if (type && type !== 'all' && ['text', 'image', 'file'].includes(type)) {
    filters.push('i.type = ?')
    params.push(type)
  }
  if (keyword) {
    const like = `%${escapeLikeValue(keyword)}%`
    filters.push(`(
      COALESCE(i.text_content, '') LIKE ? ESCAPE '\\'
      OR COALESCE(i.file_name, '') LIKE ? ESCAPE '\\'
      OR COALESCE(i.favorite_note, '') LIKE ? ESCAPE '\\'
      OR COALESCE(f.name, '') LIKE ? ESCAPE '\\'
    )`)
    params.push(like, like, like, like)
  }

  const whereSql = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
  const filteredCte = `
    WITH filtered AS (
      SELECT
        i.*,
        f.name AS favorite_folder_name,
        CASE WHEN i.group_id IS NOT NULL THEN 'g:' || CAST(i.group_id AS TEXT) ELSE 'r:' || CAST(i.id AS TEXT) END AS entity_key,
        CASE WHEN i.group_id IS NOT NULL THEN i.group_id ELSE i.id END AS entity_id
      FROM clipboard_items i
      LEFT JOIN clipboard_folders f ON f.code = i.favorite_folder_code
      ${whereSql}
    )
  `
  return { filteredCte, params, view, type, keyword, folderCode }
}

const groupItemsFromRows = (rows) => {
  const groups = new Map()
  rows.forEach(row => {
    const entityKey = String(row.entity_key || '')
    const gid = row.group_id ? Number(row.group_id) : null
    const key = entityKey || (gid ? `g:${gid}` : `r:${row.id}`)
    let group = groups.get(key)
    if (!group) {
      group = {
        id: gid || row.id,
        type: row.type,
        text_content: row.text_content || '',
        created_at: Number(row.group_created_at || row.created_at || Date.now()),
        items: [],
        group_types: [],
        favorite_folder_code: row.group_favorite_folder_code || row.favorite_folder_code || null,
        favorite_folder_name: row.group_favorite_folder_name || row.favorite_folder_name || '',
        favorite_note: row.group_favorite_note || row.favorite_note || '',
        favorited_at: Number(row.group_favorited_at || row.favorited_at || 0),
        is_favorite: !!(row.group_favorite_folder_code || row.favorite_folder_code)
      }
      groups.set(key, group)
    }
    group.group_types.push(row.type)
    if (row.type === 'text') {
      if (!group.text_content) group.text_content = row.text_content || ''
    } else {
      group.items.push(formatRow(row))
    }
  })
  return Array.from(groups.values()).map(group => {
    const unique = Array.from(new Set(group.group_types.filter(Boolean)))
    if (unique.length === 0 && group.text_content) unique.push('text')
    let type = group.type
    if (group.items.length) {
      type = unique.length === 1 ? unique[0] : 'mixed'
    } else {
      type = 'text'
    }
    return {
      id: group.id,
      type,
      text_content: group.text_content,
      created_at: group.created_at,
      items: group.items,
      group_types: unique,
      favorite_folder_code: group.favorite_folder_code || null,
      favorite_folder_name: group.favorite_folder_name || '',
      favorite_note: group.favorite_note || '',
      favorited_at: Number(group.favorited_at || 0),
      is_favorite: !!group.favorite_folder_code
    }
  })
}

// ===== 登录鉴权（单用户，HMAC 签名 Cookie）=====
const AUTH_COOKIE = 'private_clipboard_auth'
const AUTH_MAX_AGE_MS = 24 * 3600 * 1000 // 1天

const signAuthPayload = (username) => {
  const payload = { sub: username, iat: Date.now() }
  const payloadStr = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const sig = crypto.createHmac('sha256', CONFIG.authSecret).update(payloadStr).digest('base64url')
  return `${payloadStr}.${sig}`
}

const verifyAuthPayload = (token) => {
  if (!token || typeof token !== 'string') return null
  const [payloadStr, sig] = token.split('.')
  if (!payloadStr || !sig) return null
  const expected = crypto.createHmac('sha256', CONFIG.authSecret).update(payloadStr).digest('base64url')
  if (expected.length !== sig.length) return null
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null
  try {
    const payload = JSON.parse(Buffer.from(payloadStr, 'base64url').toString())
    if (!payload || typeof payload !== 'object') return null
    return payload
  } catch { return null }
}

const parseCookies = (cookieHeader) => {
  const cookies = {}
  if (!cookieHeader) return cookies
  cookieHeader.split(';').forEach(part => {
    const idx = part.indexOf('=')
    if (idx < 0) return
    const key = part.slice(0, idx).trim()
    const val = decodeURIComponent(part.slice(idx + 1).trim())
    if (key) cookies[key] = val
  })
  return cookies
}

const hasAuth = (req) => {
  const cookies = parseCookies(req.headers.cookie || '')
  const token = cookies[AUTH_COOKIE]
  if (!token) return false
  const payload = verifyAuthPayload(token)
  return !!payload
}

const mustAuth = (req, res, next) => {
  if (hasAuth(req)) return next()
  return res.status(401).json({ ok: false, error: 'unauthorized' })
}

const createRouter = () => {
  const router = express.Router()

  router.use((req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
      res.set('Pragma', 'no-cache')
      res.set('Expires', '0')
      res.set('Surrogate-Control', 'no-store')
    } catch {}
    next()
  })

  // ===== Auth 路由（白名单，不需要登录）=====
  router.post('/auth/login', (req, res) => {
    try {
      const username = String((req.body && req.body.username) || '').trim()
      const password = String((req.body && req.body.password) || '')
      if (!CONFIG.username || !CONFIG.password) {
        return res.status(500).json({ ok: false, error: 'server_not_configured' })
      }
      if (username !== CONFIG.username || password !== CONFIG.password) {
        return res.status(401).json({ ok: false, error: 'invalid_credentials' })
      }
      const token = signAuthPayload(username)
      res.cookie(AUTH_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: AUTH_MAX_AGE_MS,
        path: '/'
      })
      res.json({ ok: true })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.post('/auth/logout', (req, res) => {
    res.clearCookie(AUTH_COOKIE, { path: '/' })
    res.json({ ok: true })
  })

  router.get('/auth/me', (req, res) => {
    if (hasAuth(req)) {
      return res.json({ ok: true, authorized: true })
    }
    res.json({ ok: false, authorized: false })
  })

  // ===== 以下业务路由需要登录 =====
  router.use(mustAuth)

  router.get('/file/:id', (req, res) => {
    try {
      const id = Number.parseInt(String(req.params.id || ''), 10)
      if (!id) return res.status(400).json({ ok: false, error: 'invalid_id' })
      const row = getDb().prepare('SELECT id, type, file_name, file_mime, file_path FROM clipboard_items WHERE id = ?').get(id)
      if (!row || !row.file_path) return res.status(404).json({ ok: false, error: 'file_not_found' })
      const rel = String(row.file_path || '').replace(/^\/+/, '')
      const abs = path.join(process.cwd(), rel)
      if (!fs.existsSync(abs)) return res.status(404).json({ ok: false, error: 'file_not_found' })
      const mime = String(row.file_mime || '').trim() || 'application/octet-stream'
      res.setHeader('Content-Type', mime)
      res.setHeader('Cache-Control', 'private, no-store, max-age=0')
      const safeName = normalizeName(row.file_name || 'file')
      const isSvg = mime.toLowerCase().includes('svg+xml')
      // SVG 可在本站域名下执行脚本（存储型 XSS），一律强制下载，不允许 inline 渲染
      const isImage = !isSvg && (String(row.type || '').toLowerCase() === 'image' || mime.toLowerCase().startsWith('image/'))
      const dispositionType = isImage ? 'inline' : 'attachment'
      // fallback 文件名剔除不可打印字符与双引号，避免破坏 Content-Disposition 引号配对
      const fallbackName = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '')
      const utf8Name = encodeURIComponent(safeName)
      res.setHeader('Content-Disposition', `${dispositionType}; filename="${fallbackName}"; filename*=UTF-8''${utf8Name}`)
      return res.sendFile(abs)
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  // ===== 限时直通URL：生成 3 天有效的无鉴权直链 =====
  router.post('/share/create', (req, res) => {
    try {
      const id = Number.parseInt(String((req.body && req.body.id) || ''), 10)
      if (!id) return res.status(400).json({ ok: false, error: 'invalid_id' })
      const database = getDb()
      // 顺手清理已过期的旧链接，控制表体积
      database.prepare('DELETE FROM clipboard_share_links WHERE expires_at < ?').run(Date.now())
      const row = database.prepare('SELECT id, file_name, file_path FROM clipboard_items WHERE id = ?').get(id)
      if (!row || !row.file_path) return res.status(404).json({ ok: false, error: 'item_not_found' })
      const abs = path.join(process.cwd(), String(row.file_path || '').replace(/^\/+/, ''))
      if (!fs.existsSync(abs)) return res.status(404).json({ ok: false, error: 'file_not_found' })
      // 同一内容只保留一条有效直链：重新生成即作废旧链接，防止链接被反复外传
      database.prepare('DELETE FROM clipboard_share_links WHERE item_id = ?').run(id)
      const token = crypto.randomBytes(16).toString('hex')
      const now = Date.now()
      const expiresAt = now + SHARE_TTL_MS
      database.prepare('INSERT INTO clipboard_share_links (token, item_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(token, id, now, expiresAt)
      const url = `${CONFIG.publicBaseUrl}/share/clip/${token}`
      let expiresText = ''
      try { expiresText = new Date(expiresAt).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }) } catch { expiresText = new Date(expiresAt).toLocaleString() }
      return res.json({ ok: true, url, expires_at: expiresAt, expires_at_text: expiresText, ttl_days: 3 })
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.get('/list', (req, res) => {
    try {
      const pageSizeRaw = String((req.query && req.query.page_size) || '50').trim().toLowerCase()
      const allMode = pageSizeRaw === 'all'
      const pageSize = allMode ? 0 : toPositiveInt(pageSizeRaw, 50)
      const page = allMode ? 1 : toPositiveInt(req.query && req.query.page, 1)
      const offset = allMode ? 0 : (page - 1) * pageSize
      const { filteredCte, params, view, type, keyword, folderCode } = buildListQueryParts(req.query || {})
      const totalRow = getDb().prepare(`
        ${filteredCte}
        SELECT COUNT(1) AS cnt
        FROM (
          SELECT entity_key
          FROM filtered
          GROUP BY entity_key
        )
      `).get(...params)
      const total = Number(totalRow && totalRow.cnt ? totalRow.cnt : 0)
      const totalPages = allMode ? 1 : Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
      const safePage = allMode ? 1 : Math.min(page, totalPages)
      const safeOffset = allMode ? 0 : (safePage - 1) * pageSize
      const rows = getDb().prepare(`
        ${filteredCte},
        paged AS (
          SELECT
            entity_key,
            entity_id,
            MAX(created_at) AS group_created_at,
            MAX(COALESCE(favorite_folder_code, '')) AS group_favorite_folder_code,
            MAX(COALESCE(favorite_folder_name, '')) AS group_favorite_folder_name,
            MAX(COALESCE(favorite_note, '')) AS group_favorite_note,
            MAX(COALESCE(favorited_at, 0)) AS group_favorited_at
          FROM filtered
          GROUP BY entity_key, entity_id
          ORDER BY group_created_at DESC, entity_id DESC
          ${allMode ? '' : 'LIMIT ? OFFSET ?'}
        )
        SELECT
          filtered.*,
          paged.group_created_at,
          paged.group_favorite_folder_code,
          paged.group_favorite_folder_name,
          paged.group_favorite_note,
          paged.group_favorited_at
        FROM filtered
        JOIN paged ON paged.entity_key = filtered.entity_key
        ORDER BY paged.group_created_at DESC, paged.entity_id DESC, filtered.created_at DESC, filtered.id DESC
      `).all(...params, ...(allMode ? [] : [pageSize, safeOffset]))
      const items = groupItemsFromRows(rows)
      res.json({
        ok: true,
        items,
        pagination: {
          page: safePage,
          page_size: allMode ? 'all' : pageSize,
          total,
          total_pages: totalPages,
          is_all: allMode,
          has_prev: !allMode && safePage > 1,
          has_next: !allMode && safePage < totalPages
        },
        filters: {
          view,
          type,
          keyword,
          folder_code: folderCode || 'all'
        }
      })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.get('/folders', (req, res) => {
    try {
      const folders = getDb().prepare(`
        SELECT code, name, sort_order, created_at
        FROM clipboard_folders
        ORDER BY sort_order ASC, id ASC
      `).all()
      const rawCounts = getDb().prepare(`
        SELECT favorite_folder_code AS code, COUNT(DISTINCT CASE WHEN group_id IS NOT NULL THEN 'g:' || group_id ELSE 'r:' || id END) AS cnt
        FROM clipboard_items
        WHERE favorite_folder_code IS NOT NULL
        GROUP BY favorite_folder_code
      `).all()
      const countMap = new Map(rawCounts.map(r => [String(r.code || ''), Number(r.cnt || 0)]))
      const list = folders.map(folder => ({
        code: folder.code,
        name: folder.name,
        sort_order: Number(folder.sort_order || 1),
        created_at: Number(folder.created_at || Date.now()),
        favorite_count: countMap.get(String(folder.code || '')) || 0
      }))
      res.json({ ok: true, folders: list })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.post('/folders', (req, res) => {
    try {
      const name = String((req.body && req.body.name) || '').trim()
      if (!name) return res.status(400).json({ ok: false, error: 'invalid_folder_name' })
      const maxRow = getDb().prepare('SELECT MAX(sort_order) AS max_sort FROM clipboard_folders').get()
      const defaultSort = Number(maxRow && maxRow.max_sort ? maxRow.max_sort : 0) + 1
      const sortOrder = toPositiveInt(req.body && req.body.sort_order, defaultSort)
      const now = Date.now()
      const code = buildFolderCode()
      getDb().prepare('INSERT INTO clipboard_folders (code, name, sort_order, created_at) VALUES (?, ?, ?, ?)').run(code, name, sortOrder, now)
      res.json({ ok: true, folder: { code, name, sort_order: sortOrder, created_at: now, favorite_count: 0 } })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.patch('/folders/:code', (req, res) => {
    try {
      const code = String(req.params.code || '').trim()
      if (!code) return res.status(400).json({ ok: false, error: 'invalid_folder_code' })
      const folder = getDb().prepare('SELECT code, name, sort_order, created_at FROM clipboard_folders WHERE code = ?').get(code)
      if (!folder) return res.status(404).json({ ok: false, error: 'folder_not_found' })
      const hasName = Object.prototype.hasOwnProperty.call(req.body || {}, 'name')
      const hasSort = Object.prototype.hasOwnProperty.call(req.body || {}, 'sort_order')
      if (!hasName && !hasSort) return res.status(400).json({ ok: false, error: 'nothing_to_update' })
      const nextName = hasName ? String(req.body.name || '').trim() : String(folder.name || '')
      if (!nextName) return res.status(400).json({ ok: false, error: 'invalid_folder_name' })
      const nextSort = hasSort ? toPositiveInt(req.body.sort_order, -1) : Number(folder.sort_order || 1)
      if (!Number.isFinite(nextSort) || nextSort <= 0) return res.status(400).json({ ok: false, error: 'invalid_sort_order' })
      getDb().prepare('UPDATE clipboard_folders SET name = ?, sort_order = ? WHERE code = ?').run(nextName, nextSort, code)
      res.json({ ok: true, folder: { code, name: nextName, sort_order: nextSort, created_at: Number(folder.created_at || Date.now()) } })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.delete('/folders/:code', (req, res) => {
    try {
      const code = String(req.params.code || '').trim()
      if (!code) return res.status(400).json({ ok: false, error: 'invalid_folder_code' })
      const folder = getDb().prepare('SELECT code FROM clipboard_folders WHERE code = ?').get(code)
      if (!folder) return res.status(404).json({ ok: false, error: 'folder_not_found' })
      const used = getDb().prepare('SELECT COUNT(1) AS cnt FROM clipboard_items WHERE favorite_folder_code = ?').get(code)
      if (Number(used && used.cnt ? used.cnt : 0) > 0) {
        return res.status(409).json({ ok: false, error: 'folder_not_empty' })
      }
      getDb().prepare('DELETE FROM clipboard_folders WHERE code = ?').run(code)
      res.json({ ok: true })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.post('/favorite', (req, res) => {
    try {
      const id = Number.parseInt(String(req.body && req.body.id), 10)
      const folderCode = String((req.body && req.body.folder_code) || '').trim()
      const favoriteNote = String((req.body && req.body.favorite_note) || '').trim()
      const favoritedAt = Date.now()
      if (!id) return res.status(400).json({ ok: false, error: 'invalid_id' })
      if (!folderCode) return res.status(400).json({ ok: false, error: 'invalid_folder_code' })
      const folder = getDb().prepare('SELECT code FROM clipboard_folders WHERE code = ?').get(folderCode)
      if (!folder) return res.status(404).json({ ok: false, error: 'folder_not_found' })
      let changed = 0
      if (id < 0) {
        const info = getDb().prepare('UPDATE clipboard_items SET favorite_folder_code = ?, favorite_note = ?, favorited_at = ? WHERE group_id = ?').run(folderCode, favoriteNote, favoritedAt, id)
        changed = Number(info.changes || 0)
      } else {
        const info = getDb().prepare('UPDATE clipboard_items SET favorite_folder_code = ?, favorite_note = ?, favorited_at = ? WHERE id = ?').run(folderCode, favoriteNote, favoritedAt, id)
        changed = Number(info.changes || 0)
      }
      if (!changed) return res.status(404).json({ ok: false, error: 'item_not_found' })
      res.json({ ok: true })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.post('/unfavorite', (req, res) => {
    try {
      const id = Number.parseInt(String(req.body && req.body.id), 10)
      if (!id) return res.status(400).json({ ok: false, error: 'invalid_id' })
      let changed = 0
      if (id < 0) {
        const info = getDb().prepare('UPDATE clipboard_items SET favorite_folder_code = NULL, favorite_note = NULL, favorited_at = NULL WHERE group_id = ?').run(id)
        changed = Number(info.changes || 0)
      } else {
        const info = getDb().prepare('UPDATE clipboard_items SET favorite_folder_code = NULL, favorite_note = NULL, favorited_at = NULL WHERE id = ?').run(id)
        changed = Number(info.changes || 0)
      }
      if (!changed) return res.status(404).json({ ok: false, error: 'item_not_found' })
      res.json({ ok: true })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.post('/text', (req, res) => {
    try {
      const text = String((req.body && req.body.text) || '').trim()
      if (!text) return res.status(400).json({ ok: false, error: 'empty_text' })
      const now = Date.now()
      const info = getDb().prepare('INSERT INTO clipboard_items (type, text_content, created_at) VALUES (?, ?, ?)').run('text', text, now)
      res.json({ ok: true, id: info.lastInsertRowid })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.post('/upload', express.raw({ type: '*/*', limit: `${UPLOAD_LIMIT_MB}mb` }), (req, res) => {
    try {
      const raw = req.body
      if (!raw || !raw.length) return res.status(400).json({ ok: false, error: 'empty_file' })
      const name = String(req.query.filename || req.headers['x-file-name'] || '')
      const mime = String(req.query.mime || req.headers['x-file-type'] || req.headers['content-type'] || '')
      const gid = parseInt(String(req.query.group_id || ''), 10)
      const groupId = Number.isFinite(gid) ? gid : null
      const { rel, fileName, size } = saveFile(raw, name, mime)
      const now = Date.now()
      const type = String(mime || '').toLowerCase().startsWith('image/') ? 'image' : 'file'
      const info = getDb().prepare('INSERT INTO clipboard_items (type, file_name, file_mime, file_size, file_path, group_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        type,
        fileName,
        mime,
        size,
        rel,
        groupId,
        now
      )
      res.json({ ok: true, id: info.lastInsertRowid, path: '/' + rel.replace(/^\/+/, '') })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })

  router.use((err, req, res, next) => {
    if (!err) return next()
    if (req && req.path === '/upload') {
      if (err.type === 'entity.too.large') {
        return res.status(413).json({ ok: false, error: 'file_too_large', limit_mb: UPLOAD_LIMIT_MB })
      }
      if (err.type === 'request.aborted') {
        return res.status(400).json({ ok: false, error: 'upload_aborted' })
      }
      return res.status(500).json({ ok: false, error: 'upload_failed' })
    }
    return next(err)
  })

  router.delete('/:id', (req, res) => {
    try {
      const id = parseInt(req.params.id, 10)
      if (!id) return res.status(400).json({ ok: false, error: 'invalid_id' })
      if (id < 0) {
        const rows = getDb().prepare('SELECT id, file_path, favorite_folder_code FROM clipboard_items WHERE group_id = ?').all(id)
        if (!rows.length) return res.status(404).json({ ok: false, error: 'item_not_found' })
        const hasFavorite = rows.some(row => row && row.favorite_folder_code)
        if (hasFavorite) return res.status(409).json({ ok: false, error: 'item_favorited' })
        const ids = rows.map(row => row && row.id).filter(v => Number.isFinite(v))
        if (ids.length) {
          getDb().prepare(`DELETE FROM clipboard_share_links WHERE item_id IN (${ids.map(() => '?').join(',')})`).run(...ids)
        }
        getDb().prepare('DELETE FROM clipboard_items WHERE group_id = ?').run(id)
        rows.forEach(row => {
          if (row && row.file_path) {
            const rel = String(row.file_path || '').replace(/^\/+/, '')
            const abs = path.join(process.cwd(), rel)
            if (fs.existsSync(abs)) fs.unlinkSync(abs)
          }
        })
      } else {
        const row = getDb().prepare('SELECT file_path, favorite_folder_code FROM clipboard_items WHERE id = ?').get(id)
        if (!row) return res.status(404).json({ ok: false, error: 'item_not_found' })
        if (row.favorite_folder_code) return res.status(409).json({ ok: false, error: 'item_favorited' })
        getDb().prepare('DELETE FROM clipboard_share_links WHERE item_id = ?').run(id)
        getDb().prepare('DELETE FROM clipboard_items WHERE id = ?').run(id)
        if (row && row.file_path) {
          const rel = String(row.file_path || '').replace(/^\/+/, '')
          const abs = path.join(process.cwd(), rel)
          if (fs.existsSync(abs)) fs.unlinkSync(abs)
        }
      }
      res.json({ ok: true })
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e) })
    }
  })
  return router
}

// ===== 限时直通URL 的公开访问路由（无任何鉴权，仅供第三方浏览器/程序直连）=====
const createPublicShareRouter = () => {
  const router = express.Router()
  router.get('/clip/:token', (req, res) => {
    try {
      const token = String(req.params.token || '')
      if (!/^[a-f0-9]{32}$/.test(token)) return renderShareExpired(res)
      const row = getDb().prepare(`
        SELECT s.expires_at AS expires_at, i.type AS type, i.file_name AS file_name, i.file_mime AS file_mime, i.file_path AS file_path
        FROM clipboard_share_links s
        JOIN clipboard_items i ON i.id = s.item_id
        WHERE s.token = ?
      `).get(token)
      if (!row || !row.file_path) return renderShareExpired(res)
      if (Number(row.expires_at || 0) < Date.now()) return renderShareExpired(res)
      const abs = path.join(process.cwd(), String(row.file_path || '').replace(/^\/+/, ''))
      if (!fs.existsSync(abs)) return renderShareExpired(res)
      const mime = String(row.file_mime || '').trim() || 'application/octet-stream'
      res.setHeader('Content-Type', mime)
      res.setHeader('Cache-Control', 'private, no-store, max-age=0')
      const safeName = normalizeName(row.file_name || 'file')
      const isSvg = mime.toLowerCase().includes('svg+xml')
      // SVG 可在本站域名下执行脚本（存储型 XSS），一律强制下载，不允许 inline 渲染
      const isImage = !isSvg && (String(row.type || '').toLowerCase() === 'image' || mime.toLowerCase().startsWith('image/'))
      const dispositionType = isImage ? 'inline' : 'attachment'
      // fallback 文件名剔除不可打印字符与双引号，避免破坏 Content-Disposition 引号配对
      const fallbackName = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '')
      res.setHeader('Content-Disposition', `${dispositionType}; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`)
      return res.sendFile(abs)
    } catch (e) {
      return renderShareExpired(res)
    }
  })
  return router
}

// ===== 组装独立服务 =====
const app = express()
app.disable('x-powered-by')
app.set('etag', false)
app.use(express.json({ limit: '5mb' }))
app.use(express.static(PUBLIC_DIR, { index: 'index.html', etag: false }))

app.use(`/api/${APP_NAME}`, createRouter())
app.use('/share', createPublicShareRouter())

app.use((req, res) => res.status(404).json({ ok: false, error: 'not_found' }))

getDb()
app.listen(CONFIG.port, () => {
  console.log(`[${APP_NAME}] v${APP_VERSION} 已启动 → http://localhost:${CONFIG.port}`)
  console.log(`[${APP_NAME}] 静态目录: ${PUBLIC_DIR}`)
  console.log(`[${APP_NAME}] 数据库: ${DB_PATH}`)
  console.log(`[${APP_NAME}] 分享直链基地址: ${CONFIG.publicBaseUrl}`)
})