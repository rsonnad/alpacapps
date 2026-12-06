"use strict";

const scenes = [
  ["Marble and snow", "Snow falls over a marble headstone at dusk"],
  ["Egypt", "A closed book lies on a crate at a distant desert encampment"],
  ["The kitchen", "Two children wade outside the open door of a lamplit kitchen"],
  ["The willow", "A figure appears in mist beyond a willow and a fountain"],
  ["Evening bells", "A church tower and an amber-lit bar stand on a wet street"],
  ["Back into the world", "Lamplight stretches along an empty neighborhood street"],
];

// Album version, Various Positions (1984). Times are vocal and refrain cues.
const shots = [
  { at: 0, scene: 0, from: [.41, .53, 1], to: [.53, .55, 1.09], air: 1 },
  { at: 17.67, scene: 0, from: [.63, .49, 1.52], to: [.68, .49, 1.65], air: 1 },
  { at: 37.18, scene: 0, from: [.46, .52, 1.11], to: [.42, .54, 1], air: .23 },
  { at: 55.33, scene: 1, from: [.61, .49, 1.03], to: [.72, .42, 1.15], air: .7 },
  { at: 70.25, scene: 1, from: [.43, .63, 1.35], to: [.37, .68, 1.66], air: .44 },
  { at: 86.46, scene: 1, from: [.5, .53, 1.14], to: [.47, .55, 1.06], air: .15 },
  { at: 103.44, scene: 2, from: [.33, .51, 1.18], to: [.38, .52, 1.25], air: .34 },
  { at: 125.73, scene: 2, from: [.57, .54, 1.42], to: [.58, .55, 1.68], air: 1 },
  { at: 152.67, scene: 3, from: [.4, .53, 1.1], to: [.48, .5, 1.21], air: .6 },
  { at: 174.83, scene: 3, from: [.59, .49, 1.15], to: [.68, .47, 1.37], air: 1 },
  { at: 184.58, scene: 3, from: [.54, .52, 1.16], to: [.48, .53, 1.06], air: .43 },
  { at: 202.20, scene: 4, from: [.78, .35, 1.4], to: [.72, .4, 1.52], air: .3 },
  { at: 214.32, scene: 4, from: [.43, .51, 1.06], to: [.36, .52, 1.18], air: .47 },
  { at: 234.13, scene: 4, from: [.35, .5, 1.29], to: [.42, .51, 1.16], air: .16 },
  { at: 244.62, scene: 5, from: [.43, .53, 1.06], to: [.59, .54, 1.19], air: .21 },
  { at: 254.02, scene: 5, from: [.56, .54, 1.16], to: [.63, .53, 1.33], air: .13 },
];

const canvas = document.getElementById("stage");
const context = canvas.getContext("2d", { alpha: false });
const sceneName = document.getElementById("scene-name");
const position = document.getElementById("position");
const note = document.getElementById("player-note");
const audioFile = document.getElementById("audio-file");
const localAudio = document.getElementById("local-audio");
const playerFrame = document.querySelector(".player-frame");
const companion = document.getElementById("companion");
const visualPlay = document.getElementById("visual-play");
const visualSeek = document.getElementById("visual-seek");
const buttons = [...document.querySelectorAll("#chapters button")];
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const atlas = new Image();
atlas.src = "./night-scenes.webp";

let player;
let localSourceUrl;
let ready = false;
let previewTime = 0;
let visualStartedAt;
let activeScene = -1;
let lastFrame = "";
let queuedTime;
let lastPoll = 0;
let lastTime = 0;
let dissolve = false;
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const lerp = (from, to, amount) => from + (to - from) * amount;
const formatTime = seconds => {
  const total = Math.floor(seconds);
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
};

function drawScene(index, time, width, height) {
  const shot = shots[index];
  const end = shots[index + 1]?.at ?? 280;
  const progress = reduceMotion.matches ? 0 : clamp((time - shot.at) / (end - shot.at), 0, 1);
  const [x, y, zoom] = shot.from.map((value, i) => lerp(value, shot.to[i], progress));
  const panelWidth = atlas.naturalWidth / 2 - 6;
  const panelHeight = atlas.naturalHeight / 3 - 6;
  const scale = Math.max(width / panelWidth, height / panelHeight) * zoom;
  const frameWidth = width / scale;
  const frameHeight = height / scale;
  const xOffset = clamp(x * panelWidth - frameWidth / 2, 0, panelWidth - frameWidth);
  const yOffset = clamp(y * panelHeight - frameHeight / 2, 0, panelHeight - frameHeight);
  const left = (shot.scene % 2) * atlas.naturalWidth / 2 + 3;
  const top = Math.floor(shot.scene / 2) * atlas.naturalHeight / 3 + 3;
  context.drawImage(atlas, left + xOffset, top + yOffset, frameWidth, frameHeight, 0, 0, width, height);
}

function drawAtmosphere(shot, time, width, height) {
  const scale = width / 900;
  const snow = shot.scene === 0;
  const rain = shot.scene >= 4;
  const dust = shot.scene === 1;
  const color = snow ? "205,224,255" : dust ? "238,181,131" : "233,213,171";
  const count = snow ? 68 : rain ? 48 : 32;
  for (let i = 0; i < count; i++) {
    const z = (i % 9 + 2) / 10;
    const x = ((i * .61803399 + time * .019 * z) % 1) * width;
    const y = ((i * .41421356 + time * (snow ? .073 : rain ? .155 : .014) * z) % 1) * height;
    const opacity = (snow ? .61 : .33) * shot.air * z;
    context.fillStyle = "rgba(" + color + "," + opacity + ")";
    context.beginPath();
    if (rain) {
      context.ellipse(x, y, Math.max(.45, scale * .55 * z), scale * 6 * z, .24, 0, 2 * Math.PI);
    } else {
      context.arc(x, y, Math.max(.45, scale * (snow ? 2.45 : 1.65) * z), 0, Math.PI * 2);
    }
    context.fill();
  }
  if (shot.scene === 2 || shot.scene === 3) {
    const cx = width * (shot.scene === 2 ? .58 : .55);
    const cy = height * .54;
    const glow = context.createRadialGradient(cx, cy, 0, cx, cy, width * .43);
    const pulse = (.035 + .028 * Math.sin(time * 1.7)) * shot.air;
    glow.addColorStop(0, "rgba(251,219,175," + pulse + ")");
    glow.addColorStop(1, "rgba(251,219,175,0)");
    context.fillStyle = glow;
    context.fillRect(0, 0, width, height);
  }
}

function display(time) {
  const elapsed = formatTime(time);
  if (position.textContent !== elapsed) position.textContent = elapsed;
  if (!companion.hidden && document.activeElement !== visualSeek) visualSeek.value = time;
  visualSeek.setAttribute("aria-valuetext", elapsed);
  const index = shots.findLastIndex(shot => time >= shot.at);
  const shot = shots[index];
  if (time < lastTime || time - lastTime > .55) dissolve = false;
  else if (lastTime < shot.at && time >= shot.at) dissolve = true;
  lastTime = time;
  if (shot.scene !== activeScene) {
    activeScene = shot.scene;
    sceneName.textContent = scenes[activeScene][0];
    canvas.setAttribute("aria-label", scenes[activeScene][1]);
    buttons.forEach((button, i) => {
      if (i === activeScene) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    });
  }
  if (!atlas.complete || !atlas.naturalWidth) return;

  const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.6);
  const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
  const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  drawScene(index, time, width, height);
  const sinceCut = time - shot.at;
  if (!reduceMotion.matches && dissolve && index > 0 && sinceCut < .78) {
    context.globalAlpha = 1 - sinceCut / .78;
    drawScene(index - 1, time, width, height);
    context.globalAlpha = 1;
  }
  if (!reduceMotion.matches) drawAtmosphere(shot, time, width, height);
}

function updateVisualClock(running) {
  previewTime = readClock();
  if (running && previewTime >= 280) previewTime = 0;
  visualStartedAt = running ? performance.now() : undefined;
  visualPlay.textContent = running ? "Pause visuals" : previewTime > 0 && previewTime < 280 ? "Resume visuals" : "Start visuals";
}

function readClock() {
  const time = localSourceUrl
    ? localAudio.currentTime
    : ready ? player.getCurrentTime() : previewTime + (visualStartedAt === undefined ? 0 : (performance.now() - visualStartedAt) / 1000);
  return Number.isFinite(time) ? clamp(time, 0, 280) : 0;
}

function tick(now) {
  requestAnimationFrame(tick);
  if (now - lastPoll < 42) return;
  lastPoll = now;
  const time = readClock();
  if (visualStartedAt !== undefined && time >= 280) updateVisualClock(false);
  const key = [time.toFixed(2), canvas.clientWidth, canvas.clientHeight, reduceMotion.matches].join(":");
  if (key !== lastFrame) {
    display(time);
    lastFrame = key;
  }
}

function playbackUnavailable() {
  ready = false;
  playerFrame.hidden = true;
  if (localSourceUrl) return;
  note.textContent = "YouTube doesn’t allow this recording to play here. Use an audio file for automatic sync, or run the visuals alongside your player.";
  companion.hidden = false;
  document.getElementById("local-source").open = true;
}

buttons.forEach(button => {
  button.addEventListener("click", () => {
    const time = Number(button.dataset.time);
    previewTime = time;
    if (localSourceUrl && Number.isFinite(localAudio.duration)) {
      localAudio.currentTime = Math.min(time, localAudio.duration);
    } else if (ready) {
      const state = player.getPlayerState();
      if (state === YT.PlayerState.CUED || state === YT.PlayerState.UNSTARTED) {
        player.cueVideoById({ videoId: "a_liGf7sZx8", startSeconds: time });
      } else {
        player.seekTo(time, true);
      }
    } else {
      visualSeek.value = time;
      if (visualStartedAt !== undefined) visualStartedAt = performance.now();
      queuedTime = time;
    }
    display(time);
  });
});

visualPlay.addEventListener("click", () => updateVisualClock(visualStartedAt === undefined));
visualSeek.addEventListener("input", () => {
  previewTime = Number(visualSeek.value);
  if (visualStartedAt !== undefined) visualStartedAt = performance.now();
  display(previewTime);
});

audioFile.addEventListener("change", () => {
  const [file] = audioFile.files;
  if (!file) return;
  if (ready) player.pauseVideo();
  updateVisualClock(false);
  companion.hidden = true;
  if (localSourceUrl) URL.revokeObjectURL(localSourceUrl);
  localSourceUrl = URL.createObjectURL(file);
  localAudio.src = localSourceUrl;
  localAudio.hidden = false;
  note.textContent = "Play your audio file. The visuals follow its playback.";
});
localAudio.addEventListener("loadedmetadata", () => {
  if (Math.abs(localAudio.duration - 280) > 5) {
    note.textContent = "This file has a different runtime. For aligned cues, use the 4:40 studio recording.";
  }
});
localAudio.addEventListener("error", () => {
  URL.revokeObjectURL(localSourceUrl);
  localSourceUrl = undefined;
  localAudio.hidden = true;
  note.textContent = "This browser could not play the selected audio file. Try an MP3 or M4A copy of the studio recording.";
  companion.hidden = ready;
});

atlas.addEventListener("load", () => { lastFrame = ""; });
requestAnimationFrame(tick);

const playerTimeout = setTimeout(playbackUnavailable, 14000);
window.onYouTubeIframeAPIReady = () => {
  player = new YT.Player("recording", {
    videoId: "a_liGf7sZx8",
    host: "https://www.youtube.com",
    playerVars: {
      origin: location.origin,
      playsinline: 1,
      rel: 0,
    },
    events: {
      onReady() {
        clearTimeout(playerTimeout);
        updateVisualClock(false);
        ready = true;
        playerFrame.hidden = false;
        companion.hidden = true;
        player.getIframe().title = "Leonard Cohen — Night Comes On, official recording";
        if (!localSourceUrl) {
          note.textContent = "Use the YouTube player to start. The visuals follow as you play, pause or seek.";
        }
        if (queuedTime !== undefined) {
          player.cueVideoById({ videoId: "a_liGf7sZx8", startSeconds: queuedTime });
          queuedTime = undefined;
        }
      },
      onStateChange({ data }) {
        if (data !== YT.PlayerState.PLAYING || !localSourceUrl) return;
        localAudio.pause();
        localAudio.removeAttribute("src");
        localAudio.load();
        URL.revokeObjectURL(localSourceUrl);
        localSourceUrl = undefined;
        audioFile.value = "";
        localAudio.hidden = true;
        note.textContent = "The visuals follow the YouTube recording.";
      },
      onError({ data }) {
        console.warn("YouTube playback error", data);
        clearTimeout(playerTimeout);
        playbackUnavailable();
      },
    },
  });
};

const youtubeScript = document.createElement("script");
youtubeScript.src = "https://www.youtube.com/iframe_api";
youtubeScript.async = true;
youtubeScript.addEventListener("error", () => {
  clearTimeout(playerTimeout);
  playbackUnavailable();
});
document.head.append(youtubeScript);
