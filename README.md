# watchroom

Minimal, self-hosted web app for two people to watch the same video in sync with real-time voice chat.

No accounts. No cloud storage. No database. Just a shared room.

## Install

```bash
npm install
```

## Run

```bash
npm start
```

The server starts at `http://localhost:3000`.

## How to Use

### Host

1. Open `http://localhost:3000` in your browser
2. Click **"create room"**
3. Share the 6-character room ID (or the full URL) with your friend
4. Click **"select video file"** to load a video from your local disk
5. Wait for your friend to join — you'll see a green dot and a "friend joined" notification

### Guest

1. Open `http://localhost:3000` in your browser
2. Enter the room ID your friend shared, click **"join"**
3. Click **"select video file"** to load the **same video file** from your local disk
4. You're synced — either of you can play, pause, or seek and it syncs to the other

### Controls

- **Click/tap the screen** to show controls (they auto-hide after 3 seconds)
- **Play/Pause**: the ▶/⏸ button, or click the video itself when controls are visible
- **Seek**: drag the progress bar
- **Mic toggle**: the 🎙 button — click to mute/unmute your microphone

## Important Notes

### Both users need the same video file

The video is **never uploaded to any server**. Both users must have the same video file on their own device and select it independently. The app syncs playback commands (play, pause, seek) — not the video data itself.

### HTTPS required for production

WebRTC and `getUserMedia` (microphone access) require a **secure context**: either `localhost` or HTTPS.

For local development, `localhost` works fine. For deployment over the internet, you must serve the app over HTTPS.

### Testing over the internet with ngrok

```bash
# Install ngrok: https://ngrok.com/download
ngrok http 3000
```

This gives you a public HTTPS URL. Share it with your friend — both of you use that URL to access the app.

### Security limitations

- **No authentication**: anyone who knows a room ID can join. Share links privately.
- **Room IDs are short** (6 characters): this is fine for private sharing, not for public use.
- **No encryption** beyond what WebRTC provides for voice chat and what HTTPS provides for the WebSocket connection.

## Tech Stack

- Node.js + Express.js
- `ws` (WebSocket library)
- Vanilla HTML/CSS/JavaScript
- Native HTML5 `<video>` element
- Native WebRTC APIs (browser-native)

## License

MIT
