import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import multer from 'multer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = createServer(app);
const PORT = process.env.PORT || 3000;

// Uploads directory
const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Multer config — store per room
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const roomId = req.params.roomId;
    const roomDir = path.join(UPLOADS_DIR, roomId);
    if (!fs.existsSync(roomDir)) {
      fs.mkdirSync(roomDir, { recursive: true });
    }
    cb(null, roomDir);
  },
  filename: (req, file, cb) => {
    // Keep original extension for proper MIME type serving
    const ext = path.extname(file.originalname);
    cb(null, `video${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 * 1024 } // 10 GB max
});

// Serve static files from /public
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
//  Video Upload Endpoint
// ============================================================

app.post('/upload/:roomId', (req, res) => {
  const roomId = req.params.roomId;

  if (!/^[a-z0-9]{6}$/.test(roomId)) {
    return res.status(400).json({ error: 'Invalid room ID' });
  }

  // Check room exists
  if (!rooms.has(roomId)) {
    return res.status(404).json({ error: 'Room not found' });
  }

  upload.single('video')(req, res, (err) => {
    if (err) {
      console.error('Upload error:', err);
      return res.status(500).json({ error: 'Upload failed' });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    const room = rooms.get(roomId);
    if (room) {
      room.videoFile = req.file.path;
      room.videoMime = req.file.mimetype;
      room.videoSize = req.file.size;
      room.videoReady = true;
    }

    console.log(`Room ${roomId}: video uploaded (${(req.file.size / 1024 / 1024).toFixed(1)} MB)`);

    // Notify the guest that video is ready
    if (room && room.guest) {
      send(room.guest, { type: 'video_ready' });
    }

    res.json({ ok: true, size: req.file.size });
  });
});

// ============================================================
//  Video Streaming Endpoint (with Range support for seeking)
// ============================================================

app.get('/video/:roomId', (req, res) => {
  const roomId = req.params.roomId;

  if (!/^[a-z0-9]{6}$/.test(roomId)) {
    return res.status(400).send('Invalid room ID');
  }

  const room = rooms.get(roomId);
  if (!room || !room.videoFile || !room.videoReady) {
    return res.status(404).send('Video not found');
  }

  const filePath = room.videoFile;
  const fileSize = room.videoSize;
  const mimeType = room.videoMime || 'video/mp4';

  const range = req.headers.range;

  if (range) {
    // Range request — needed for seeking
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunkSize = end - start + 1;

    const stream = fs.createReadStream(filePath, { start, end });
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': mimeType,
    });
    stream.pipe(res);
  } else {
    // Full file
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes',
    });
    fs.createReadStream(filePath).pipe(res);
  }
});

// ============================================================
//  WebSocket Server — Room Management & Relay
// ============================================================

const wss = new WebSocketServer({ server });

// In-memory rooms: Map<roomId, { host, guest, videoFile, videoReady, ... }>
const rooms = new Map();

// Helper: find the other client in a room
function getPeer(ws) {
  const roomId = ws._roomId;
  if (!roomId) return null;
  const room = rooms.get(roomId);
  if (!room) return null;
  if (room.host === ws) return room.guest;
  if (room.guest === ws) return room.host;
  return null;
}

// Helper: send JSON to a websocket
function send(ws, data) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(data));
  }
}

// Validate room ID: exactly 6 lowercase alphanumeric
function isValidRoomId(id) {
  return typeof id === 'string' && /^[a-z0-9]{6}$/.test(id);
}

// Clean up uploaded files for a room
function cleanupRoomFiles(roomId) {
  const roomDir = path.join(UPLOADS_DIR, roomId);
  if (fs.existsSync(roomDir)) {
    fs.rm(roomDir, { recursive: true, force: true }, (err) => {
      if (err) console.error(`Failed to cleanup ${roomId}:`, err);
      else console.log(`Room ${roomId}: files cleaned up`);
    });
  }
}

wss.on('connection', (ws) => {
  ws._roomId = null;
  ws._role = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return; // Ignore malformed messages
    }

    const { type } = msg;

    // ------ Join a room ------
    if (type === 'join') {
      const roomId = msg.roomId;

      if (!isValidRoomId(roomId)) {
        send(ws, { type: 'error', message: 'Invalid room ID' });
        ws.close();
        return;
      }

      if (!rooms.has(roomId)) {
        // Create new room, this user is the host
        rooms.set(roomId, {
          host: ws,
          guest: null,
          videoFile: null,
          videoMime: null,
          videoSize: 0,
          videoReady: false
        });
        ws._roomId = roomId;
        ws._role = 'host';
        send(ws, { type: 'joined', role: 'host' });
        console.log(`Room ${roomId}: host joined`);
      } else {
        const room = rooms.get(roomId);

        if (room.host && room.guest) {
          // Room is full
          send(ws, { type: 'error', message: 'Room is full' });
          ws.close();
          return;
        }

        // Assign as guest
        room.guest = ws;
        ws._roomId = roomId;
        ws._role = 'guest';
        send(ws, { type: 'joined', role: 'guest' });
        send(room.host, { type: 'peer_joined' });

        // If video already uploaded, tell guest immediately
        if (room.videoReady) {
          send(ws, { type: 'video_ready' });
        }

        console.log(`Room ${roomId}: guest joined`);
      }
      return;
    }

    // ------ Relay messages (sync, RTC signaling) ------
    const relayTypes = ['sync', 'rtc_offer', 'rtc_answer', 'rtc_ice_candidate'];
    if (relayTypes.includes(type)) {
      const peer = getPeer(ws);
      if (peer) {
        send(peer, msg);
      }
      return;
    }
  });

  ws.on('close', () => {
    const roomId = ws._roomId;
    if (!roomId) return;

    const room = rooms.get(roomId);
    if (!room) return;

    const role = ws._role;

    if (role === 'host') {
      // Host left — kick guest and destroy room
      if (room.guest) {
        send(room.guest, { type: 'peer_left' });
        room.guest._roomId = null;
        room.guest._role = null;
        room.guest.close();
      }
      rooms.delete(roomId);
      cleanupRoomFiles(roomId);
      console.log(`Room ${roomId}: host left, room destroyed`);
    } else if (role === 'guest') {
      // Guest left — notify host, keep room alive
      room.guest = null;
      if (room.host) {
        send(room.host, { type: 'peer_left' });
      }
      console.log(`Room ${roomId}: guest left`);
    }

    ws._roomId = null;
    ws._role = null;
  });

  ws.on('error', (err) => {
    console.error('WebSocket error:', err.message);
  });
});

// ============================================================
//  Start
// ============================================================

server.listen(PORT, () => {
  console.log(`watchtogether running at http://localhost:${PORT}`);
});
