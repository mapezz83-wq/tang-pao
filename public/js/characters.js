import { LOOKS } from "./looks.js";

function shade(hex, amount) {
  const n = hex.replace("#", "");
  const num = parseInt(n, 16);
  const r = Math.max(0, Math.min(255, (num >> 16) + amount));
  const g = Math.max(0, Math.min(255, ((num >> 8) & 255) + amount));
  const b = Math.max(0, Math.min(255, (num & 255) + amount));
  return `rgb(${r},${g},${b})`;
}

function oval(ctx, x, y, rx, ry, fill, stroke, sw) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = sw;
    ctx.stroke();
  }
}

function drawHair(ctx, look, s, facing, t) {
  const sway = Math.sin(t * 3) * s * 0.01;
  ctx.fillStyle = look.hair;
  ctx.strokeStyle = "#3a2a28";
  ctx.lineWidth = Math.max(1.2, s * 0.035);
  if (look.id === 0) {
    oval(ctx, -s * 0.28, -s * 0.42 + sway, s * 0.13, s * 0.13, look.hair, "#3a2a28", ctx.lineWidth);
    oval(ctx, s * 0.28, -s * 0.42 + sway, s * 0.13, s * 0.13, look.hair, "#3a2a28", ctx.lineWidth);
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.28, s * 0.34, s * 0.22, 0, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
  } else if (look.id === 1) {
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.3, s * 0.36, s * 0.24, 0, Math.PI * 1.05, Math.PI * 1.95);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = look.accent;
    ctx.beginPath();
    ctx.ellipse(s * 0.22, -s * 0.46, s * 0.1, s * 0.06, 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (look.id === 2) {
    ctx.beginPath();
    ctx.moveTo(-s * 0.34, -s * 0.12);
    ctx.quadraticCurveTo(-s * 0.4, -s * 0.52, 0, -s * 0.54);
    ctx.quadraticCurveTo(s * 0.4, -s * 0.52, s * 0.34, -s * 0.12);
    ctx.quadraticCurveTo(s * 0.2, -s * 0.28, 0, -s * 0.22);
    ctx.quadraticCurveTo(-s * 0.2, -s * 0.28, -s * 0.34, -s * 0.12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = look.accent;
    ctx.beginPath();
    ctx.moveTo(s * 0.18, -s * 0.5);
    ctx.lineTo(s * 0.24, -s * 0.38);
    ctx.lineTo(s * 0.12, -s * 0.4);
    ctx.closePath();
    ctx.fill();
  } else if (look.id === 3) {
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.28, s * 0.35, s * 0.24, 0, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
    oval(ctx, s * 0.3, -s * 0.08 + sway, s * 0.1, s * 0.2, look.hair, "#3a2a28", ctx.lineWidth);
  } else if (look.id === 4) {
    ctx.fillStyle = look.hairDark;
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.34, s * 0.36, s * 0.2, 0, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = look.accent;
    ctx.fillRect(-s * 0.22, -s * 0.4, s * 0.44, s * 0.08);
  } else if (look.id === 5) {
    oval(ctx, -s * 0.26, -s * 0.48, s * 0.12, s * 0.14, look.hair, "#3a2a28", ctx.lineWidth);
    oval(ctx, s * 0.26, -s * 0.48, s * 0.12, s * 0.14, look.hair, "#3a2a28", ctx.lineWidth);
    ctx.fillStyle = look.hair;
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.26, s * 0.36, s * 0.24, 0, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
  } else if (look.id === 6) {
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.28, s * 0.36, s * 0.24, 0, Math.PI * 1.02, Math.PI * 1.98);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ffd0e4";
    for (let i = -1; i <= 1; i += 1) {
      oval(ctx, i * s * 0.16, -s * 0.5, s * 0.07, s * 0.07, "#ffd0e4", "#3a2a28", 1);
    }
  } else {
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.3, s * 0.35, s * 0.22, 0, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = look.accent;
    ctx.beginPath();
    ctx.moveTo(-s * 0.16, s * 0.02);
    ctx.quadraticCurveTo(0, s * 0.16, s * 0.16, s * 0.02);
    ctx.lineTo(s * 0.1, s * 0.1);
    ctx.quadraticCurveTo(0, s * 0.2, -s * 0.1, s * 0.1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  if (facing === 3) {
    ctx.fillStyle = look.hairDark;
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.22, s * 0.3, s * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawFace(ctx, look, s, facing, blink) {
  if (facing === 3) return;
  const eyeY = -s * 0.2;
  const spread = facing === 1 || facing === 2 ? s * 0.1 : s * 0.12;
  const shift = facing === 1 ? -s * 0.04 : facing === 2 ? s * 0.04 : 0;
  ctx.fillStyle = look.blush;
  ctx.globalAlpha = 0.55;
  oval(ctx, -s * 0.18 + shift, -s * 0.1, s * 0.07, s * 0.045, look.blush);
  oval(ctx, s * 0.18 + shift, -s * 0.1, s * 0.07, s * 0.045, look.blush);
  ctx.globalAlpha = 1;
  ctx.fillStyle = look.eye;
  if (blink) {
    ctx.strokeStyle = look.eye;
    ctx.lineWidth = Math.max(1.2, s * 0.03);
    ctx.beginPath();
    ctx.moveTo(-spread + shift - s * 0.05, eyeY);
    ctx.lineTo(-spread + shift + s * 0.05, eyeY);
    ctx.moveTo(spread + shift - s * 0.05, eyeY);
    ctx.lineTo(spread + shift + s * 0.05, eyeY);
    ctx.stroke();
  } else {
    oval(ctx, -spread + shift, eyeY, s * 0.055, s * 0.07, "#fff");
    oval(ctx, spread + shift, eyeY, s * 0.055, s * 0.07, "#fff");
    oval(ctx, -spread + shift + s * 0.01, eyeY + s * 0.01, s * 0.032, s * 0.042, look.eye);
    oval(ctx, spread + shift + s * 0.01, eyeY + s * 0.01, s * 0.032, s * 0.042, look.eye);
    oval(ctx, -spread + shift + s * 0.02, eyeY - s * 0.015, s * 0.012, s * 0.014, "#fff");
    oval(ctx, spread + shift + s * 0.02, eyeY - s * 0.015, s * 0.012, s * 0.014, "#fff");
  }
  ctx.strokeStyle = look.eye;
  ctx.lineWidth = Math.max(1.1, s * 0.028);
  ctx.beginPath();
  ctx.arc(shift, -s * 0.08, s * 0.07, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
}

export function drawCharacter(ctx, player, px, py, size, time, opts = {}) {
  const look = LOOKS[player.color % LOOKS.length];
  const s = size;
  const trapped = Boolean(player.trapped);
  const dead = player.alive === false;
  const moving = Boolean(player.moving) && !trapped && !dead;
  const walk = moving ? Math.sin((player.walk || time * 10) * 1.1) : Math.sin(time * 2.2) * 0.15;
  const bob = trapped ? Math.sin(time * 10) * s * 0.03 : walk * s * 0.035;
  const squash = player.placeAnim > 0 ? 1.08 : 1;
  const facing = player.facing ?? 0;
  const blink = Math.sin(time * 1.7 + player.color) > 0.96;

  ctx.save();
  ctx.translate(px, py + bob);

  ctx.fillStyle = "rgba(40, 30, 20, 0.22)";
  ctx.beginPath();
  ctx.ellipse(0, s * 0.42, s * 0.28, s * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();

  if (dead) {
    ctx.globalAlpha = Math.max(0, 1 - (opts.fade || 0));
    ctx.translate(0, -((opts.fade || 0) * s * 0.4));
  }

  ctx.scale(squash, 2 - squash);

  const outline = "#3a2a28";
  const lw = Math.max(1.3, s * 0.038);

  const legSwing = moving ? walk * s * 0.08 : 0;
  oval(ctx, -s * 0.12, s * 0.3 + legSwing, s * 0.09, s * 0.08, look.bodyDark, outline, lw);
  oval(ctx, s * 0.12, s * 0.3 - legSwing, s * 0.09, s * 0.08, look.bodyDark, outline, lw);

  const arm = player.placeAnim > 0 ? s * 0.16 : moving ? walk * s * 0.06 : 0;
  oval(ctx, -s * 0.28, s * 0.08 - arm, s * 0.09, s * 0.1, look.body, outline, lw);
  oval(ctx, s * 0.28, s * 0.08 + arm, s * 0.09, s * 0.1, look.body, outline, lw);

  const bodyGrad = ctx.createLinearGradient(0, -s * 0.05, 0, s * 0.32);
  bodyGrad.addColorStop(0, shade(look.body, 18));
  bodyGrad.addColorStop(1, look.bodyDark);
  oval(ctx, 0, s * 0.12, s * 0.26, s * 0.22, bodyGrad, outline, lw);
  oval(ctx, 0, s * 0.14, s * 0.14, s * 0.12, look.belly);

  const headGrad = ctx.createRadialGradient(-s * 0.1, -s * 0.32, s * 0.05, 0, -s * 0.22, s * 0.38);
  headGrad.addColorStop(0, "#fff6ee");
  headGrad.addColorStop(0.35, look.belly);
  headGrad.addColorStop(1, look.body);
  oval(ctx, 0, -s * 0.2, s * 0.36, s * 0.34, headGrad, outline, lw);

  drawHair(ctx, look, s, facing, time);
  drawFace(ctx, look, s, facing, blink);

  if (player.placeAnim > 0) {
    oval(ctx, s * 0.02, s * 0.02, s * 0.1, s * 0.1, "rgba(170,230,255,0.9)", "#3a7ca5", lw);
  }

  ctx.restore();

  if (trapped) {
    ctx.save();
    ctx.translate(px, py);
    const wobble = 1 + Math.sin(time * 8) * 0.03;
    ctx.scale(wobble, 2 - wobble);
    const bubble = ctx.createRadialGradient(-s * 0.12, -s * 0.16, s * 0.05, 0, 0, s * 0.52);
    bubble.addColorStop(0, "rgba(255,255,255,0.55)");
    bubble.addColorStop(0.45, "rgba(150,220,255,0.28)");
    bubble.addColorStop(1, "rgba(80,170,230,0.18)");
    oval(ctx, 0, 0, s * 0.5, s * 0.5, bubble, "rgba(70,140,190,0.85)", Math.max(1.4, s * 0.04));
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.beginPath();
    ctx.ellipse(-s * 0.16, -s * 0.18, s * 0.1, s * 0.06, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

export function drawPortrait(canvas, color) {
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const size = canvas.clientWidth || 56;
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);
  drawCharacter(
    ctx,
    { color, facing: 0, moving: false, alive: true, trapped: false, walk: 0, placeAnim: 0 },
    size / 2,
    size * 0.58,
    size * 0.92,
    0.4
  );
}
