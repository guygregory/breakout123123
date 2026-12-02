"use strict";

(() => {
  const WORLD = { width: 960, height: 540, wall: 18, ceiling: 38 };
  const COLORS = ["#e8344e", "#14945f", "#f4c84d", "#e8344e", "#14945f"];
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const elements = {
    score: document.getElementById("score"),
    highScore: document.getElementById("high-score"),
    level: document.getElementById("level"),
    lives: document.getElementById("lives"),
    overlay: document.getElementById("overlay"),
    overlayKicker: document.getElementById("overlay-kicker"),
    overlayTitle: document.getElementById("overlay-title"),
    overlayCopy: document.getElementById("overlay-copy"),
    overlayHint: document.getElementById("overlay-hint"),
    primary: document.getElementById("primary-button"),
    pause: document.getElementById("pause-button"),
    pauseLabel: document.getElementById("pause-label"),
    restart: document.getElementById("restart-button"),
    sound: document.getElementById("sound-button"),
    announcement: document.getElementById("announcement")
  };

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const particles = [];
  const trails = [];
  const popups = [];
  let audioContext = null;
  let soundEnabled = false;
  let highScore = readHighScore();
  let lastTime = performance.now();
  let accumulator = 0;
  let announcementTimer = 0;
  let shake = 0;
  let paddleFlash = 0;
  let lastUiSignature = "";

  class BreakoutGame {
    constructor() {
      this.keys = { left: false, right: false };
      this.pointerTarget = null;
      this.reset();
    }

    reset() {
      this.score = 0;
      this.lives = 3;
      this.level = 1;
      this.state = "idle";
      this.previousState = "idle";
      this.paddle = { x: WORLD.width / 2, y: 492, width: 120, height: 13 };
      this.createLevel();
    }

    createLevel() {
      const columns = 11;
      const brickWidth = 72;
      const brickHeight = 20;
      const gapX = 8;
      const gapY = 9;
      const totalWidth = columns * brickWidth + (columns - 1) * gapX;
      const startX = (WORLD.width - totalWidth) / 2;
      this.bricks = [];
      for (let row = 0; row < 5; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          this.bricks.push({
            x: startX + column * (brickWidth + gapX),
            y: 82 + row * (brickHeight + gapY),
            width: brickWidth,
            height: brickHeight,
            row,
            alive: true
          });
        }
      }
      this.paddle.width = Math.max(82, 120 - (this.level - 1) * 9);
      this.levelHits = 0;
      this.serve();
    }

    serve() {
      this.ball = {
        x: this.paddle.x,
        y: this.paddle.y - 13,
        radius: 7,
        vx: 0,
        vy: 0
      };
    }

    get remainingBricks() {
      return this.bricks.reduce((total, brick) => total + Number(brick.alive), 0);
    }

    get ballSpeed() {
      return Math.min(720, 340 + (this.level - 1) * 52 + this.levelHits * 1.8);
    }

    begin() {
      if (this.state === "level-clear") {
        this.level += 1;
        this.createLevel();
      } else {
        this.reset();
      }
      this.state = "ready";
    }

    launch() {
      if (this.state !== "ready") return;
      const direction = this.level % 2 === 0 ? -1 : 1;
      this.ball.vx = this.ballSpeed * 0.38 * direction;
      this.ball.vy = -Math.sqrt(this.ballSpeed ** 2 - this.ball.vx ** 2);
      this.state = "playing";
      emit("launch");
    }

    togglePause() {
      if (this.state === "paused") {
        this.state = this.previousState;
      } else if (this.state === "playing" || this.state === "ready") {
        this.previousState = this.state;
        this.state = "paused";
        this.keys.left = false;
        this.keys.right = false;
        this.pointerTarget = null;
      }
    }

    update(delta) {
      if (this.state !== "playing" && this.state !== "ready") return;
      const keyboardDirection = Number(this.keys.right) - Number(this.keys.left);
      if (keyboardDirection !== 0) {
        this.paddle.x += keyboardDirection * 650 * delta;
        this.pointerTarget = null;
      } else if (this.pointerTarget !== null) {
        const distance = this.pointerTarget - this.paddle.x;
        this.paddle.x += clamp(distance, -1200 * delta, 1200 * delta);
      }
      const halfPaddle = this.paddle.width / 2;
      this.paddle.x = clamp(this.paddle.x, WORLD.wall + halfPaddle, WORLD.width - WORLD.wall - halfPaddle);

      if (this.state === "ready") {
        this.serve();
        return;
      }

      const steps = Math.max(1, Math.ceil(this.ballSpeed * delta / (this.ball.radius * 0.45)));
      for (let step = 0; step < steps && this.state === "playing"; step += 1) {
        this.physicsStep(delta / steps);
      }
    }

    physicsStep(delta) {
      const ball = this.ball;
      ball.x += ball.vx * delta;
      ball.y += ball.vy * delta;

      if (ball.x - ball.radius < WORLD.wall) {
        ball.x = WORLD.wall + ball.radius;
        ball.vx = Math.abs(ball.vx);
        emit("wall");
      } else if (ball.x + ball.radius > WORLD.width - WORLD.wall) {
        ball.x = WORLD.width - WORLD.wall - ball.radius;
        ball.vx = -Math.abs(ball.vx);
        emit("wall");
      }

      if (ball.y - ball.radius < WORLD.ceiling) {
        ball.y = WORLD.ceiling + ball.radius;
        ball.vy = Math.abs(ball.vy);
        emit("wall");
      }

      this.resolvePaddleCollision();

      for (const brick of this.bricks) {
        if (!brick.alive || !this.resolveBrickCollision(brick)) continue;
        brick.alive = false;
        this.levelHits += 1;
        const points = (5 - brick.row) * 10 * this.level;
        this.score += points;
        normalizeBallSpeed();
        emit("brick", {
          x: brick.x + brick.width / 2,
          y: brick.y + brick.height / 2,
          color: COLORS[brick.row],
          points
        });
        if (this.remainingBricks === 0) {
          this.state = this.level >= 4 ? "won" : "level-clear";
          emit(this.state);
        }
        break;
      }

      if (ball.y - ball.radius > WORLD.height) {
        this.lives -= 1;
        this.state = this.lives > 0 ? "ready" : "game-over";
        this.serve();
        emit("miss");
      }
    }

    resolvePaddleCollision() {
      const ball = this.ball;
      const paddle = this.paddle;
      const left = paddle.x - paddle.width / 2;
      const right = paddle.x + paddle.width / 2;
      if (
        ball.vy <= 0 ||
        ball.y + ball.radius < paddle.y ||
        ball.y - ball.radius > paddle.y + paddle.height ||
        ball.x + ball.radius < left ||
        ball.x - ball.radius > right
      ) {
        return;
      }
      const offset = clamp((ball.x - paddle.x) / (paddle.width / 2), -1, 1);
      let angle = offset * Math.PI * 0.38;
      if (Math.abs(angle) < 0.1) angle = (ball.vx >= 0 ? 1 : -1) * 0.1;
      ball.vx = Math.sin(angle) * this.ballSpeed;
      ball.vy = -Math.cos(angle) * this.ballSpeed;
      ball.y = paddle.y - ball.radius - 0.1;
      emit("paddle", { x: ball.x, y: paddle.y });
    }

    resolveBrickCollision(brick) {
      const ball = this.ball;
      const nearestX = clamp(ball.x, brick.x, brick.x + brick.width);
      const nearestY = clamp(ball.y, brick.y, brick.y + brick.height);
      let normalX = ball.x - nearestX;
      let normalY = ball.y - nearestY;
      const distance = Math.hypot(normalX, normalY);
      if (distance >= ball.radius) return false;

      let penetration = ball.radius - distance;
      if (distance > 0) {
        normalX /= distance;
        normalY /= distance;
      } else {
        const sides = [
          { distance: ball.x - brick.x, x: -1, y: 0 },
          { distance: brick.x + brick.width - ball.x, x: 1, y: 0 },
          { distance: ball.y - brick.y, x: 0, y: -1 },
          { distance: brick.y + brick.height - ball.y, x: 0, y: 1 }
        ];
        const nearestSide = sides.reduce((nearest, side) => side.distance < nearest.distance ? side : nearest);
        normalX = nearestSide.x;
        normalY = nearestSide.y;
        penetration = ball.radius + nearestSide.distance;
      }

      ball.x += normalX * (penetration + 0.1);
      ball.y += normalY * (penetration + 0.1);
      const dot = ball.vx * normalX + ball.vy * normalY;
      if (dot < 0) {
        ball.vx -= 2 * dot * normalX;
        ball.vy -= 2 * dot * normalY;
      }
      if (Math.abs(ball.vy) < this.ballSpeed * 0.2) {
        ball.vy = Math.sign(ball.vy || -1) * this.ballSpeed * 0.2;
        ball.vx = Math.sign(ball.vx || 1) * Math.sqrt(this.ballSpeed ** 2 - ball.vy ** 2);
      }
      return true;
    }
  }

  const game = new BreakoutGame();

  function normalizeBallSpeed() {
    const magnitude = Math.hypot(game.ball.vx, game.ball.vy);
    if (magnitude === 0) return;
    const scale = game.ballSpeed / magnitude;
    game.ball.vx *= scale;
    game.ball.vy *= scale;
  }

  function readHighScore() {
    try {
      const value = Number(window.localStorage.getItem("neon-breakout-high-score"));
      return Number.isSafeInteger(value) && value > 0 ? value : 0;
    } catch {
      return 0;
    }
  }

  function saveHighScore() {
    highScore = Math.max(highScore, game.score);
    try {
      window.localStorage.setItem("neon-breakout-high-score", String(highScore));
    } catch {
      // The game remains fully playable when storage is unavailable.
    }
  }

  function playTone(frequency, duration = 0.07, waveform = "triangle", volume = 0.03) {
    if (!soundEnabled) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    audioContext ||= new AudioContext();
    if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(frequency, audioContext.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.7, audioContext.currentTime + duration);
    gain.gain.setValueAtTime(volume, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + duration);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + duration);
  }

  function announce(message) {
    window.clearTimeout(announcementTimer);
    elements.announcement.textContent = message;
    elements.announcement.classList.add("show");
    announcementTimer = window.setTimeout(() => elements.announcement.classList.remove("show"), 1300);
  }

  function burst(x, y, color, count = 16) {
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 60 + Math.random() * 180;
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0.38 + Math.random() * 0.3,
        maxLife: 0.68,
        size: 2 + Math.random() * 3,
        color
      });
    }
  }

  function emit(type, detail = {}) {
    if (type === "brick") {
      playTone(440 + (5 - detail.points / (10 * game.level)) * 80, 0.09);
      shake = reducedMotion ? 0 : 3;
      burst(detail.x, detail.y, detail.color, reducedMotion ? 6 : 18);
      popups.push({ x: detail.x, y: detail.y, points: detail.points, color: detail.color, life: 0.7 });
    } else if (type === "paddle") {
      paddleFlash = 1;
      playTone(240, 0.06);
    } else if (type === "wall") {
      playTone(155, 0.035, "sine", 0.012);
    } else if (type === "launch") {
      playTone(540, 0.1);
    } else if (type === "miss") {
      trails.length = 0;
      playTone(115, 0.35, "sawtooth", 0.025);
      announce(game.lives ? `${game.lives} ${game.lives === 1 ? "LIFE" : "LIVES"} REMAIN` : "GAME OVER");
      saveHighScore();
    } else if (type === "level-clear" || type === "won") {
      playTone(880, 0.4);
      saveHighScore();
    }
  }

  function setOverlay(kicker, title, copy, button, hint) {
    elements.overlayKicker.textContent = kicker;
    elements.overlayTitle.innerHTML = title;
    elements.overlayCopy.textContent = copy;
    elements.primary.innerHTML = `${button} <span aria-hidden="true">▶</span>`;
    elements.overlayHint.innerHTML = hint;
  }

  function syncUi(force = false) {
    highScore = Math.max(highScore, game.score);
    const signature = [game.state, game.score, highScore, game.level, game.lives].join(":");
    if (!force && signature === lastUiSignature) return;
    lastUiSignature = signature;
    elements.score.textContent = String(game.score).padStart(6, "0");
    elements.highScore.textContent = String(highScore).padStart(6, "0");
    elements.level.textContent = String(game.level).padStart(2, "0");
    elements.lives.innerHTML = [0, 1, 2]
      .map((index) => `<span class="life${index >= game.lives ? " lost" : ""}"></span>`)
      .join("");
    elements.lives.setAttribute("aria-label", `${game.lives} lives remaining`);
    elements.pause.disabled = !["playing", "ready", "paused"].includes(game.state);
    elements.pauseLabel.textContent = game.state === "paused" ? "RESUME" : "PAUSE";
    elements.pause.setAttribute("aria-label", game.state === "paused" ? "Resume game" : "Pause game");
    elements.overlay.hidden = game.state === "playing" || game.state === "ready";

    if (game.state === "idle") {
      setOverlay("INSERT HOLIDAY SPIRIT", "READY<br><span>ELF ONE?</span>", "Unwrap every brick before Christmas morning.", "START GAME", "PRESS <kbd>SPACE</kbd> TO START");
    } else if (game.state === "paused") {
      setOverlay("COCOA BREAK", "GAME<br><span>PAUSED</span>", "The snow is frozen. Your holiday run is safe.", "RESUME", "PRESS <kbd>SPACE</kbd> OR <kbd>P</kbd>");
    } else if (game.state === "level-clear") {
      setOverlay(`WORKSHOP ${String(game.level).padStart(2, "0")} COMPLETE`, "GIFTS<br><span>UNWRAPPED</span>", "The next delivery is faster and your candy cane gets smaller.", "NEXT WORKSHOP", "PRESS <kbd>SPACE</kbd> TO CONTINUE");
    } else if (game.state === "won") {
      setOverlay("CHRISTMAS SAVED", "MERRY<br><span>VICTORY!</span>", `Final score: ${game.score.toLocaleString()}. Every present is ready for delivery.`, "PLAY AGAIN", "PRESS <kbd>SPACE</kbd> TO RESTART");
    } else if (game.state === "game-over") {
      setOverlay("SLEIGH GROUNDED", "GAME<br><span>OVER</span>", `Final score: ${game.score.toLocaleString()}. The workshop is ready for another run.`, "TRY AGAIN", "PRESS <kbd>SPACE</kbd> TO RESTART");
    }
  }

  function primaryAction() {
    if (game.state === "paused") {
      game.togglePause();
    } else if (game.state === "ready") {
      game.launch();
    } else if (game.state === "playing") {
      game.togglePause();
    } else {
      game.begin();
      game.launch();
      particles.length = 0;
      trails.length = 0;
      popups.length = 0;
    }
    syncUi(true);
    canvas.focus({ preventScroll: true });
  }

  function restart() {
    saveHighScore();
    game.reset();
    particles.length = 0;
    trails.length = 0;
    popups.length = 0;
    game.begin();
    syncUi(true);
    announce("NEW DELIVERY");
    canvas.focus({ preventScroll: true });
  }

  function toggleSound() {
    soundEnabled = !soundEnabled;
    elements.sound.setAttribute("aria-pressed", String(soundEnabled));
    elements.sound.setAttribute("aria-label", soundEnabled ? "Mute sound" : "Enable sound");
    if (soundEnabled) playTone(660, 0.12);
  }

  function pauseSafely() {
    game.keys.left = false;
    game.keys.right = false;
    game.pointerTarget = null;
    if (game.state === "playing" || game.state === "ready") {
      game.togglePause();
      syncUi(true);
    }
    saveHighScore();
  }

  function pointerX(event) {
    const bounds = canvas.getBoundingClientRect();
    return (event.clientX - bounds.left) / bounds.width * WORLD.width;
  }

  elements.primary.addEventListener("click", primaryAction);
  elements.restart.addEventListener("click", restart);
  elements.pause.addEventListener("click", () => {
    game.togglePause();
    syncUi(true);
    canvas.focus({ preventScroll: true });
  });
  elements.sound.addEventListener("click", toggleSound);

  window.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (["ArrowLeft", "ArrowRight", "Space", "KeyP", "KeyR", "KeyM"].includes(event.code)) {
      event.preventDefault();
    }
    if (event.code === "ArrowLeft") game.keys.left = true;
    if (event.code === "ArrowRight") game.keys.right = true;
    if (event.repeat) return;
    if (event.code === "Space") primaryAction();
    if (event.code === "KeyP") {
      game.togglePause();
      syncUi(true);
    }
    if (event.code === "KeyR") restart();
    if (event.code === "KeyM") toggleSound();
  });

  window.addEventListener("keyup", (event) => {
    if (event.code === "ArrowLeft") game.keys.left = false;
    if (event.code === "ArrowRight") game.keys.right = false;
  });

  canvas.addEventListener("pointermove", (event) => {
    game.pointerTarget = pointerX(event);
  });
  canvas.addEventListener("pointerdown", (event) => {
    game.pointerTarget = pointerX(event);
    if (game.state === "ready") game.launch();
    syncUi(true);
    canvas.focus({ preventScroll: true });
  });
  window.addEventListener("blur", pauseSafely);
  window.addEventListener("pagehide", saveHighScore);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pauseSafely();
  });

  function roundedRect(x, y, width, height, radius) {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
  }

  function drawBackground(time) {
    ctx.fillStyle = "#061611";
    ctx.fillRect(0, 0, WORLD.width, WORLD.height);

    const glow = ctx.createRadialGradient(480, 210, 10, 480, 210, 600);
    glow.addColorStop(0, "rgba(18, 104, 67, 0.22)");
    glow.addColorStop(1, "rgba(6, 22, 17, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WORLD.width, WORLD.height);

    ctx.lineWidth = 0.6;
    ctx.strokeStyle = "rgba(154, 207, 178, 0.07)";
    for (let x = WORLD.wall; x <= WORLD.width - WORLD.wall; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, WORLD.ceiling);
      ctx.lineTo(x, WORLD.height);
      ctx.stroke();
    }
    for (let y = WORLD.ceiling; y <= WORLD.height; y += 40) {
      ctx.beginPath();
      ctx.moveTo(WORLD.wall, y);
      ctx.lineTo(WORLD.width - WORLD.wall, y);
      ctx.stroke();
    }

    for (let index = 0; index < 70; index += 1) {
      const speed = 0.018 + (index % 5) * 0.004;
      const x = (index * 173 + time * speed) % 980 - 10;
      const y = (index * 97 + time * (speed * 0.7)) % 540;
      const size = 1.2 + (index % 4) * 0.65;
      const sway = Math.sin(time * 0.001 + index) * 7;
      ctx.fillStyle = `rgba(242, 255, 249, ${0.22 + (index % 3) * 0.12})`;
      ctx.beginPath();
      ctx.arc(x + sway, y, size, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = "rgba(150, 207, 177, 0.3)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(WORLD.wall, WORLD.height);
    ctx.lineTo(WORLD.wall, WORLD.ceiling);
    ctx.lineTo(WORLD.width - WORLD.wall, WORLD.ceiling);
    ctx.lineTo(WORLD.width - WORLD.wall, WORLD.height);
    ctx.stroke();

    ctx.strokeStyle = "rgba(37, 112, 71, 0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(28, 54);
    ctx.quadraticCurveTo(240, 78, 470, 54);
    ctx.quadraticCurveTo(710, 78, 932, 54);
    ctx.stroke();
    const lightColors = ["#ff435d", "#f5c451", "#63e6a8"];
    for (let index = 0; index < 15; index += 1) {
      const x = 45 + index * 62;
      const y = 57 + Math.sin(index * 0.8) * 9;
      const color = lightColors[index % lightColors.length];
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
  }

  function drawBricks() {
    for (const brick of game.bricks) {
      if (!brick.alive) continue;
      const color = COLORS[brick.row];
      ctx.shadowColor = color;
      ctx.shadowBlur = 13;
      ctx.fillStyle = color;
      roundedRect(brick.x, brick.y, brick.width, brick.height, 4);
      ctx.fill();
      ctx.shadowBlur = 0;
      const sheen = ctx.createLinearGradient(0, brick.y, 0, brick.y + brick.height);
      sheen.addColorStop(0, "rgba(255,255,255,0.42)");
      sheen.addColorStop(0.35, "rgba(255,255,255,0.04)");
      sheen.addColorStop(1, "rgba(0,0,0,0.22)");
      ctx.fillStyle = sheen;
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.5)";
      ctx.fillRect(brick.x + 7, brick.y + 3, brick.width - 14, 1);
      ctx.fillStyle = brick.row === 2 ? "#e8344e" : "#f4c84d";
      ctx.fillRect(brick.x + brick.width / 2 - 2, brick.y, 4, brick.height);
      ctx.fillRect(brick.x, brick.y + brick.height / 2 - 1.5, brick.width, 3);
      ctx.beginPath();
      ctx.arc(brick.x + brick.width / 2 - 5, brick.y + 3, 5, 0, Math.PI * 2);
      ctx.arc(brick.x + brick.width / 2 + 5, brick.y + 3, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawPaddleAndBall() {
    const paddle = game.paddle;
    ctx.shadowColor = "#f4f7ef";
    ctx.shadowBlur = 18 + paddleFlash * 18;
    ctx.fillStyle = "#f4f7ef";
    roundedRect(paddle.x - paddle.width / 2, paddle.y, paddle.width, paddle.height, 6);
    ctx.fill();
    ctx.save();
    roundedRect(paddle.x - paddle.width / 2, paddle.y, paddle.width, paddle.height, 6);
    ctx.clip();
    ctx.fillStyle = "#e8344e";
    for (let x = paddle.x - paddle.width / 2 - 14; x < paddle.x + paddle.width / 2 + 14; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, paddle.y + paddle.height);
      ctx.lineTo(x + 10, paddle.y + paddle.height);
      ctx.lineTo(x + 22, paddle.y);
      ctx.lineTo(x + 12, paddle.y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    roundedRect(paddle.x - paddle.width / 2 + 11, paddle.y + 2, paddle.width - 22, 3, 2);
    ctx.fill();

    for (let index = 0; index < trails.length; index += 1) {
      const trail = trails[index];
      ctx.fillStyle = `rgba(232,52,78,${index / trails.length * 0.16})`;
      ctx.beginPath();
      ctx.arc(trail.x, trail.y, game.ball.radius * index / trails.length, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.shadowColor = "#ffffff";
    ctx.shadowBlur = 20;
    ctx.fillStyle = "#f4fffe";
    ctx.beginPath();
    ctx.arc(game.ball.x, game.ball.y, game.ball.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(148, 172, 163, 0.5)";
    ctx.beginPath();
    ctx.arc(game.ball.x - 2.5, game.ball.y - 2, 1.2, 0, Math.PI * 2);
    ctx.arc(game.ball.x + 2.8, game.ball.y + 1.5, 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    if (game.state === "ready") {
      ctx.setLineDash([4, 8]);
      ctx.strokeStyle = "rgba(245,196,81,0.38)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(game.ball.x, game.ball.y - 18);
      ctx.lineTo(game.ball.x + 46 * (game.level % 2 === 0 ? -1 : 1), game.ball.y - 140);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  function drawEffects() {
    for (const particle of particles) {
      ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife);
      ctx.fillStyle = particle.color;
      ctx.shadowColor = particle.color;
      ctx.shadowBlur = 8;
      ctx.fillRect(particle.x, particle.y, particle.size, particle.size);
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    for (const popup of popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 2);
      ctx.fillStyle = popup.color;
      ctx.font = "bold 14px Courier New";
      ctx.textAlign = "center";
      ctx.fillText(`+${popup.points}`, popup.x, popup.y);
    }
    ctx.globalAlpha = 1;
  }

  function draw(time) {
    const bounds = canvas.getBoundingClientRect();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const renderWidth = Math.round(bounds.width * pixelRatio);
    const renderHeight = Math.round(bounds.height * pixelRatio);
    if (canvas.width !== renderWidth || canvas.height !== renderHeight) {
      canvas.width = renderWidth;
      canvas.height = renderHeight;
    }
    ctx.setTransform(canvas.width / WORLD.width, 0, 0, canvas.height / WORLD.height, 0, 0);
    ctx.clearRect(0, 0, WORLD.width, WORLD.height);
    ctx.save();
    if (shake > 0) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }
    drawBackground(time);
    drawBricks();
    drawPaddleAndBall();
    drawEffects();
    ctx.restore();
  }

  function updateEffects(delta) {
    for (let index = particles.length - 1; index >= 0; index -= 1) {
      const particle = particles[index];
      particle.life -= delta;
      particle.x += particle.vx * delta;
      particle.y += particle.vy * delta;
      particle.vy += 190 * delta;
      if (particle.life <= 0) particles.splice(index, 1);
    }
    for (let index = popups.length - 1; index >= 0; index -= 1) {
      popups[index].life -= delta;
      popups[index].y -= 28 * delta;
      if (popups[index].life <= 0) popups.splice(index, 1);
    }
    if (game.state === "playing" && !reducedMotion) {
      trails.push({ x: game.ball.x, y: game.ball.y });
      if (trails.length > 10) trails.shift();
    } else if (trails.length > 0) {
      trails.shift();
    }
    shake = Math.max(0, shake - delta * 20);
    paddleFlash = Math.max(0, paddleFlash - delta * 5);
  }

  function frame(now) {
    const delta = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    accumulator += delta;
    while (accumulator >= 1 / 120) {
      game.update(1 / 120);
      accumulator -= 1 / 120;
    }
    if (game.state !== "paused") updateEffects(delta);
    syncUi();
    draw(now);
    window.requestAnimationFrame(frame);
  }

  syncUi(true);
  window.requestAnimationFrame(frame);
})();
