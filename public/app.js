// ============================================================
//  watchroom — app.js
//  Complete: Controls, Video Playback, Upload/Stream, Sync, WebRTC
// ============================================================

// --- DOM refs ---
const video = document.getElementById('video');
const controlsOverlay = document.getElementById('controls-overlay');
const controlsBar = document.getElementById('controls-bar');
const playBtn = document.getElementById('play-btn');
const seekBar = document.getElementById('seek-bar');
const timeDisplay = document.getElementById('time-display');
const micBtn = document.getElementById('mic-btn');
const roomIdEl = document.getElementById('room-id');
const uploadPrompt = document.getElementById('upload-prompt');
const fileInput = document.getElementById('file-input');
const videoError = document.getElementById('video-error');
const statusDot = document.getElementById('status-dot');
const waitingMsg = document.getElementById('waiting-msg');
const notification = document.getElementById('notification');
const connLost = document.getElementById('conn-lost');
const uploadProgress = document.getElementById('upload-progress');
const uploadProgressBar = document.getElementById('upload-progress-bar');
const uploadProgressText = document.getElementById('upload-progress-text');

// --- State ---
const params = new URLSearchParams(window.location.search);
const roomId = params.get('id');
let hideTimer = null;
let controlsVisible = false;
let videoLoaded = false;
let isSyncingFromPeer = false;
let myRole = null;       // 'host' or 'guest'
let peerConnected = false;
let ws = null;

// WebRTC state
let peerConnection = null;
let localStream = null;
let localAudioTrack = null;
let micEnabled = true;
let remoteAudioEl = null;
let micPermissionGranted = false;

// Redirect if no valid room ID
if (!roomId || !/^[a-z0-9]{6}$/.test(roomId)) {
  window.location.href = '/';
}

// Display room ID
roomIdEl.textContent = roomId;

// ============================================================
//  Controls Visibility
// ============================================================

function showControls() {
  controlsBar.classList.add('visible');
  controlsVisible = true;
  resetHideTimer();
}

function hideControls() {
  controlsBar.classList.remove('visible');
  controlsVisible = false;
}

function resetHideTimer() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideControls, 3000);
}

// Click on overlay
controlsOverlay.addEventListener('click', (e) => {
  if (controlsBar.contains(e.target)) return;
  if (!controlsVisible) {
    showControls();
  } else if (videoLoaded) {
    togglePlay();
  }
});

// Touch support
controlsOverlay.addEventListener('touchend', (e) => {
  if (controlsBar.contains(e.target)) return;
  if (!controlsVisible) {
    e.preventDefault();
    showControls();
  } else if (videoLoaded) {
    e.preventDefault();
    togglePlay();
  }
});

// Interactions on controls bar reset hide timer
controlsBar.addEventListener('mouseenter', resetHideTimer);
controlsBar.addEventListener('click', (e) => {
  e.stopPropagation();
  resetHideTimer();
});
controlsBar.addEventListener('input', resetHideTimer);

// ============================================================
//  Format Time
// ============================================================

function formatTime(seconds) {
  if (!seconds || isNaN(seconds) || !isFinite(seconds)) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

// ============================================================
//  Video Playback
// ============================================================

function togglePlay() {
  if (!videoLoaded) return;
  if (video.paused) {
    video.play();
  } else {
    video.pause();
  }
}

// File selection — HOST only: upload to server + play locally
fileInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  // Immediately play locally for the host (instant)
  const localUrl = URL.createObjectURL(file);
  video.src = localUrl;
  video.load();
  uploadPrompt.classList.add('hidden');
  videoError.style.display = 'none';
  videoLoaded = true;

  // Upload to server in the background so guest can stream
  uploadToServer(file);
});

async function uploadToServer(file) {
  // Show progress
  uploadProgress.classList.remove('hidden');
  uploadProgressBar.style.width = '0%';
  uploadProgressText.textContent = 'uploading for your friend... 0%';

  const formData = new FormData();
  formData.append('video', file);

  try {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/upload/${roomId}`);

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) {
        const pct = Math.round((e.loaded / e.total) * 100);
        uploadProgressBar.style.width = `${pct}%`;
        uploadProgressText.textContent = `uploading for your friend... ${pct}%`;
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status === 200) {
        uploadProgressText.textContent = 'upload complete — your friend can watch now';
        setTimeout(() => {
          uploadProgress.classList.add('hidden');
        }, 3000);
      } else {
        uploadProgressText.textContent = 'upload failed';
      }
    });

    xhr.addEventListener('error', () => {
      uploadProgressText.textContent = 'upload failed — check connection';
    });

    xhr.send(formData);
  } catch (err) {
    console.error('Upload error:', err);
    uploadProgressText.textContent = 'upload failed';
  }
}

// Load video from server (for guest)
function loadVideoFromServer() {
  video.src = `/video/${roomId}`;
  video.load();
  uploadPrompt.classList.add('hidden');
  videoError.style.display = 'none';
  videoLoaded = true;
}

// Video error
video.addEventListener('error', () => {
  if (video.src && video.src !== window.location.href) {
    videoError.style.display = 'block';
    uploadPrompt.classList.remove('hidden');
    videoLoaded = false;
  }
});

// Metadata loaded
video.addEventListener('loadedmetadata', () => {
  seekBar.max = video.duration;
  seekBar.value = 0;
  timeDisplay.textContent = `0:00 / ${formatTime(video.duration)}`;
});

// Time update
video.addEventListener('timeupdate', () => {
  if (!seekBar.matches(':active')) {
    seekBar.value = video.currentTime;
  }
  timeDisplay.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
});

// Play/pause button
playBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  togglePlay();
});

// Update icon + send sync
video.addEventListener('play', () => {
  playBtn.textContent = '⏸';
  if (!isSyncingFromPeer) sendSync('play');
});

video.addEventListener('pause', () => {
  playBtn.textContent = '▶';
  if (!isSyncingFromPeer) sendSync('pause');
});

video.addEventListener('ended', () => {
  playBtn.textContent = '▶';
});

// Seek bar
seekBar.addEventListener('input', () => {
  video.currentTime = parseFloat(seekBar.value);
  timeDisplay.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
  resetHideTimer();
});

seekBar.addEventListener('change', () => {
  if (!isSyncingFromPeer) sendSync('seek');
});

// ============================================================
//  WebSocket Connection
// ============================================================

function connectWS() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${window.location.host}`);

  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ type: 'join', roomId }));
    connLost.classList.remove('show');
  });

  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    handleMessage(msg);
  });

  ws.addEventListener('close', () => {
    connLost.classList.add('show');
    statusDot.classList.remove('connected');
    peerConnected = false;
  });

  ws.addEventListener('error', () => {
    // Error will be followed by close event
  });
}

function handleMessage(msg) {
  switch (msg.type) {

    case 'joined':
      myRole = msg.role;
      if (myRole === 'host') {
        waitingMsg.classList.remove('hidden');
        // Host sees the file picker
      } else {
        // Guest: hide file picker, show "waiting for video..." until host uploads
        document.getElementById('upload-label').textContent = 'waiting for host to share video...';
        fileInput.style.display = 'none';
        document.getElementById('upload-hint').style.display = 'none';
      }
      break;

    case 'peer_joined':
      peerConnected = true;
      statusDot.classList.add('connected');
      waitingMsg.classList.add('hidden');
      showNotification('friend joined');
      // Host initiates WebRTC
      if (myRole === 'host') {
        startWebRTC(true);
      }
      break;

    case 'peer_left':
      peerConnected = false;
      statusDot.classList.remove('connected');
      showNotification('friend left');
      cleanupWebRTC();
      break;

    case 'error':
      if (msg.message === 'Room is full') {
        window.location.href = '/?error=full';
      }
      break;

    case 'sync':
      applySync(msg);
      break;

    case 'video_ready':
      // Guest: video is available on server, load it
      if (myRole === 'guest') {
        showNotification('video ready — loading...');
        loadVideoFromServer();
      }
      break;

    // WebRTC signaling
    case 'rtc_offer':
      handleRTCOffer(msg);
      break;

    case 'rtc_answer':
      handleRTCAnswer(msg);
      break;

    case 'rtc_ice_candidate':
      handleICECandidate(msg);
      break;
  }
}

// ============================================================
//  Sync — Send & Receive
// ============================================================

function sendSync(action) {
  if (!ws || ws.readyState !== 1) return;
  if (!videoLoaded) return;
  ws.send(JSON.stringify({
    type: 'sync',
    action,
    currentTime: video.currentTime
  }));
}

function applySync(msg) {
  if (!videoLoaded) return;
  isSyncingFromPeer = true;

  video.currentTime = msg.currentTime;

  if (msg.action === 'play') {
    video.play().catch(() => {});
  } else if (msg.action === 'pause') {
    video.pause();
  }
  // 'seek' just sets currentTime, already done above

  // Small delay before re-enabling local sync sending
  setTimeout(() => {
    isSyncingFromPeer = false;
  }, 100);
}

// ============================================================
//  Notification helper
// ============================================================

function showNotification(msg, durationMs = 2000) {
  notification.textContent = msg;
  notification.classList.add('show');
  setTimeout(() => {
    notification.classList.remove('show');
  }, durationMs);
}

// ============================================================
//  WebRTC Voice Chat
// ============================================================

const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

// Request mic permission early
async function requestMicPermission() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    localAudioTrack = localStream.getAudioTracks()[0];
    micPermissionGranted = true;
    micBtn.style.display = '';
  } catch (err) {
    console.log('Mic permission denied or unavailable');
    micPermissionGranted = false;
    micBtn.style.display = 'none';
  }
}

function createPeerConnection() {
  peerConnection = new RTCPeerConnection(rtcConfig);

  if (localStream) {
    localStream.getTracks().forEach((track) => {
      peerConnection.addTrack(track, localStream);
    });
  }

  peerConnection.onicecandidate = (event) => {
    if (event.candidate && ws && ws.readyState === 1) {
      ws.send(JSON.stringify({
        type: 'rtc_ice_candidate',
        candidate: event.candidate
      }));
    }
  };

  peerConnection.ontrack = (event) => {
    if (remoteAudioEl) {
      remoteAudioEl.remove();
    }
    remoteAudioEl = document.createElement('audio');
    remoteAudioEl.srcObject = event.streams[0];
    remoteAudioEl.autoplay = true;
    remoteAudioEl.style.display = 'none';
    document.body.appendChild(remoteAudioEl);
  };

  peerConnection.oniceconnectionstatechange = () => {
    const state = peerConnection.iceConnectionState;
    console.log('ICE state:', state);
    if (state === 'failed') {
      console.error('WebRTC ICE connection failed');
    }
  };
}

async function startWebRTC(isInitiator) {
  createPeerConnection();

  if (isInitiator) {
    try {
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      ws.send(JSON.stringify({
        type: 'rtc_offer',
        sdp: offer.sdp
      }));
    } catch (err) {
      console.error('Failed to create RTC offer:', err);
    }
  }
}

async function handleRTCOffer(msg) {
  if (!peerConnection) {
    createPeerConnection();
  }

  try {
    await peerConnection.setRemoteDescription(
      new RTCSessionDescription({ type: 'offer', sdp: msg.sdp })
    );
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);
    ws.send(JSON.stringify({
      type: 'rtc_answer',
      sdp: answer.sdp
    }));
  } catch (err) {
    console.error('Failed to handle RTC offer:', err);
  }
}

async function handleRTCAnswer(msg) {
  try {
    await peerConnection.setRemoteDescription(
      new RTCSessionDescription({ type: 'answer', sdp: msg.sdp })
    );
  } catch (err) {
    console.error('Failed to handle RTC answer:', err);
  }
}

async function handleICECandidate(msg) {
  if (!peerConnection) return;
  try {
    await peerConnection.addIceCandidate(new RTCIceCandidate(msg.candidate));
  } catch (err) {
    console.error('Failed to add ICE candidate:', err);
  }
}

function cleanupWebRTC() {
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
  if (remoteAudioEl) {
    remoteAudioEl.remove();
    remoteAudioEl = null;
  }
}

// ============================================================
//  Mic Toggle
// ============================================================

micBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!localAudioTrack) return;

  micEnabled = !micEnabled;
  localAudioTrack.enabled = micEnabled;

  if (micEnabled) {
    micBtn.textContent = '🎙';
    micBtn.classList.remove('muted');
  } else {
    micBtn.textContent = '🔇';
    micBtn.classList.add('muted');
  }

  resetHideTimer();
});

// ============================================================
//  Init
// ============================================================

async function init() {
  await requestMicPermission();
  connectWS();
}

init();
